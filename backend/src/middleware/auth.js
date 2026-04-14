import { verifyAccessToken, extractTokenFromHeader } from '../utils/jwt.js';
import { logAction, ACTIONS, SEVERITY_LEVELS } from '../utils/logger.js';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * JWT authentication middleware
 * Verifies access token and attaches user to request
 */
export const authenticateJWT = async (req, res, next) => {
  try {
    const token = extractTokenFromHeader(req.header('Authorization'));

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Access token required',
        code: 'NO_TOKEN'
      });
    }

    // Verify token
    const decoded = verifyAccessToken(token);

    // Fetch user from database
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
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
      return res.status(401).json({
        success: false,
        message: 'User not found',
        code: 'USER_NOT_FOUND'
      });
    }

    if (!user.isActive) {
      await logAction({
        userId: user.id,
        action: ACTIONS.UNAUTHORIZED_ACCESS,
        resource: 'authentication',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        method: req.method,
        endpoint: req.originalUrl,
        severity: SEVERITY_LEVELS.WARNING,
        details: 'Attempted access with inactive account'
      });

      return res.status(403).json({
        success: false,
        message: 'Account is inactive',
        code: 'ACCOUNT_INACTIVE'
      });
    }

    // Format permissions
    const permissions = user.role.permissions.map(rp => ({
      resource: rp.permission.resource,
      action: rp.permission.action
    }));

    // Attach user to request
    req.user = {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      roleId: user.roleId,
      roleName: user.role.name,
      permissions,
      lastLogin: user.lastLogin
    };

    req.token = token;

    next();
  } catch (error) {
    const ipAddress = req.ip;
    
    if (error.message.includes('expired')) {
      return res.status(401).json({
        success: false,
        message: 'Token expired',
        code: 'TOKEN_EXPIRED'
      });
    }

    if (error.message.includes('Invalid')) {
      await logAction({
        action: ACTIONS.UNAUTHORIZED_ACCESS,
        resource: 'authentication',
        ipAddress,
        userAgent: req.get('user-agent'),
        method: req.method,
        endpoint: req.originalUrl,
        severity: SEVERITY_LEVELS.WARNING,
        details: 'Invalid token provided',
        errorMessage: error.message
      });

      return res.status(401).json({
        success: false,
        message: 'Invalid token',
        code: 'INVALID_TOKEN'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Authentication failed',
      error: error.message
    });
  }
};

/**
 * Optional authentication middleware
 * Doesn't fail if token is missing, but verifies if present
 */
export const optionalAuth = async (req, res, next) => {
  try {
    const token = extractTokenFromHeader(req.header('Authorization'));

    if (!token) {
      return next();
    }

    const decoded = verifyAccessToken(token);
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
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

    if (user && user.isActive) {
      const permissions = user.role.permissions.map(rp => ({
        resource: rp.permission.resource,
        action: rp.permission.action
      }));

      req.user = {
        id: user.id,
        email: user.email,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        roleId: user.roleId,
        roleName: user.role.name,
        permissions
      };

      req.token = token;
    }

    next();
  } catch (error) {
    // If token verification fails, continue without authentication
    next();
  }
};

export default {
  authenticateJWT,
  optionalAuth
};
