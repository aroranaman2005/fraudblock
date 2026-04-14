import express from 'express';
import { PrismaClient } from '@prisma/client';
import { hashPassword, comparePassword, validatePasswordStrength } from '../utils/auth.js';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt.js';
import { logAction, ACTIONS, SEVERITY_LEVELS } from '../utils/logger.js';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';

const router = express.Router();
const prisma = new PrismaClient();

const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION = 15 * 60 * 1000; // 15 minutes

/**
 * POST /auth/register
 * Register a new user (Admin only for security)
 */
router.post('/register', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { email, username, password, firstName, lastName, roleId } = req.body;

    // Validation
    if (!email || !username || !password || !roleId) {
      return res.status(400).json({
        success: false,
        message: 'Email, username, password, and roleId are required'
      });
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      return res.status(400).json({
        success: false,
        message: 'Password does not meet requirements',
        errors: passwordValidation.errors
      });
    }

    // Check if user already exists
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: email.toLowerCase() },
          { username: username.toLowerCase() }
        ]
      }
    });

    if (existingUser) {
      await logAction({
        userId: req.user.id,
        action: ACTIONS.USER_CREATED,
        resource: 'user',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: 400,
        severity: SEVERITY_LEVELS.WARNING,
        details: `Registration attempt with existing email/username: ${email}`
      });

      return res.status(409).json({
        success: false,
        message: 'Email or username already exists'
      });
    }

    // Verify role exists
    const role = await prisma.role.findUnique({
      where: { id: parseInt(roleId) }
    });

    if (!role) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role ID'
      });
    }

    // Hash password
    const passwordHash = await hashPassword(password);

    // Create user
    const user = await prisma.user.create({
      data: {
        email: email.toLowerCase(),
        username: username.toLowerCase(),
        passwordHash,
        firstName: firstName || null,
        lastName: lastName || null,
        roleId: parseInt(roleId),
        isActive: true
      },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true
              }
            }
          }
        }
      }
    });

    // Log user creation
    await logAction({
      userId: req.user.id,
      targetUserId: user.id,
      action: ACTIONS.USER_CREATED,
      resource: 'user',
      resourceId: user.id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 201,
      severity: SEVERITY_LEVELS.INFO,
      details: `New user created: ${user.email}`
    });

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role.name
      }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Registration failed',
      error: error.message
    });
  }
});

/**
 * POST /auth/login
 * User login with email and password
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password, rememberMe = false } = req.body;
    const ipAddress = req.ip;
    const userAgent = req.get('user-agent');

    // Validation
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required'
      });
    }

    // Find user by email
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true
              }
            }
          }
        }
      }
    });

    if (!user) {
      // Log failed login attempt
      await logAction({
        action: ACTIONS.USER_LOGIN_FAILED,
        resource: 'authentication',
        ipAddress,
        userAgent,
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: 401,
        severity: SEVERITY_LEVELS.WARNING,
        details: `Failed login attempt with email: ${email}`
      });

      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    // Check if account is locked
    if (user.lockoutUntil && user.lockoutUntil > new Date()) {
      await logAction({
        userId: user.id,
        action: ACTIONS.USER_LOGIN_FAILED,
        resource: 'authentication',
        ipAddress,
        userAgent,
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: 403,
        severity: SEVERITY_LEVELS.WARNING,
        details: 'Account is locked due to multiple failed login attempts'
      });

      return res.status(403).json({
        success: false,
        message: 'Account is temporarily locked. Please try again later.',
        retryAfter: Math.ceil((user.lockoutUntil.getTime() - Date.now()) / 1000)
      });
    }

    // Check if account is active
    if (!user.isActive) {
      await logAction({
        userId: user.id,
        action: ACTIONS.USER_LOGIN_FAILED,
        resource: 'authentication',
        ipAddress,
        userAgent,
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: 403,
        severity: SEVERITY_LEVELS.WARNING,
        details: 'Login attempted on inactive account'
      });

      return res.status(403).json({
        success: false,
        message: 'Account is inactive'
      });
    }

    // Verify password
    const isPasswordValid = await comparePassword(password, user.passwordHash);

    if (!isPasswordValid) {
      // Increment failed login attempts
      const failedAttempts = user.failedLoginAttempts + 1;
      let lockoutUntil = user.lockoutUntil;

      if (failedAttempts >= MAX_LOGIN_ATTEMPTS) {
        lockoutUntil = new Date(Date.now() + LOCKOUT_DURATION);
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: failedAttempts,
          lockoutUntil: failedAttempts >= MAX_LOGIN_ATTEMPTS ? lockoutUntil : null
        }
      });

      await logAction({
        userId: user.id,
        action: ACTIONS.USER_LOGIN_FAILED,
        resource: 'authentication',
        ipAddress,
        userAgent,
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: 401,
        severity: SEVERITY_LEVELS.WARNING,
        details: `Invalid password attempt (${failedAttempts}/${MAX_LOGIN_ATTEMPTS})`
      });

      if (failedAttempts >= MAX_LOGIN_ATTEMPTS) {
        return res.status(403).json({
          success: false,
          message: 'Too many failed login attempts. Account locked.'
        });
      }

      return res.status(401).json({
        success: false,
        message: 'Invalid email or password',
        attemptsRemaining: MAX_LOGIN_ATTEMPTS - failedAttempts
      });
    }

    // Reset failed login attempts on successful login
    const now = new Date();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockoutUntil: null,
        lastLogin: now
      }
    });

    // Format permissions
    const permissions = user.role.permissions.map(rp => ({
      resource: rp.permission.resource,
      action: rp.permission.action
    }));

    // Generate tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role.name
    });

    const refreshToken = generateRefreshToken({
      userId: user.id,
      email: user.email
    });

    // Store refresh token in database
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // 7 days

    await prisma.session.create({
      data: {
        userId: user.id,
        refreshToken,
        expiresAt,
        ipAddress,
        userAgent,
        deviceId: req.headers['x-device-id'] || 'unknown'
      }
    });

    // Log successful login
    await logAction({
      userId: user.id,
      action: ACTIONS.USER_LOGIN,
      resource: 'authentication',
      ipAddress,
      userAgent,
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO,
      details: `User logged in successfully`
    });

    res.json({
      success: true,
      message: 'Login successful',
      tokens: {
        accessToken,
        refreshToken,
        expiresIn: '15m',
        tokenType: 'Bearer'
      },
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        role: {
          id: user.role.id,
          name: user.role.name,
          description: user.role.description
        },
        permissions
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Login failed',
      error: error.message
    });
  }
});

/**
 * POST /auth/refresh
 * Refresh access token using refresh token
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        message: 'Refresh token required'
      });
    }

    // Verify refresh token signature
    let decoded;
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid or expired refresh token'
      });
    }

    // Check if token exists in database and is not revoked
    const session = await prisma.session.findUnique({
      where: { refreshToken }
    });

    if (!session || session.isRevoked || session.expiresAt < new Date()) {
      return res.status(401).json({
        success: false,
        message: 'Refresh token is invalid or expired'
      });
    }

    // Generate new access token
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      include: {
        role: true
      }
    });

    if (!user || !user.isActive) {
      return res.status(401).json({
        success: false,
        message: 'User not found or inactive'
      });
    }

    const newAccessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role.name
    });

    await logAction({
      userId: user.id,
      action: 'token_refreshed',
      resource: 'authentication',
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO
    });

    res.json({
      success: true,
      message: 'Token refreshed successfully',
      tokens: {
        accessToken: newAccessToken,
        expiresIn: '15m',
        tokenType: 'Bearer'
      }
    });
  } catch (error) {
    console.error('Token refresh error:', error);
    res.status(500).json({
      success: false,
      message: 'Token refresh failed',
      error: error.message
    });
  }
});

/**
 * POST /auth/logout
 * User logout with token revocation
 */
router.post('/logout', authenticateJWT, async (req, res) => {
  try {
    const { refreshToken } = req.body;
    const userId = req.user.id;

    // Revoke refresh token if provided
    if (refreshToken) {
      await prisma.session.updateMany({
        where: {
          refreshToken,
          userId
        },
        data: {
          isRevoked: true
        }
      });
    } else {
      // Revoke all sessions for this user
      await prisma.session.updateMany({
        where: { userId },
        data: { isRevoked: true }
      });
    }

    // Log logout
    await logAction({
      userId,
      action: ACTIONS.USER_LOGOUT,
      resource: 'authentication',
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO
    });

    res.json({
      success: true,
      message: 'Logout successful'
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Logout failed',
      error: error.message
    });
  }
});

/**
 * GET /auth/profile
 * Get current user profile
 */
router.get('/profile', authenticateJWT, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true
              }
            }
          }
        }
      }
    });

    const permissions = user.role.permissions.map(rp => ({
      resource: rp.permission.resource,
      action: rp.permission.action
    }));

    res.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        role: {
          id: user.role.id,
          name: user.role.name,
          description: user.role.description
        },
        permissions,
        lastLogin: user.lastLogin,
        createdAt: user.createdAt
      }
    });
  } catch (error) {
    console.error('Profile fetch error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch profile',
      error: error.message
    });
  }
});

export default router;
