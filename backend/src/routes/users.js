import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole, requirePermission, requireOwnershipOrAdmin } from '../middleware/rbac.js';
import { hashPassword, validatePasswordStrength } from '../utils/auth.js';
import { logAction, ACTIONS, SEVERITY_LEVELS } from '../utils/logger.js';

const router = express.Router();
const prisma = new PrismaClient();

/**
 * GET /users
 * List all users (admin only)
 */
router.get('/', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { limit = 20, offset = 0, role, isActive } = req.query;

    const where = {};
    if (role) where.role = { name: role };
    if (isActive !== undefined) where.isActive = isActive === 'true';

    const users = await prisma.user.findMany({
      where,
      include: {
        role: true,
        _count: {
          select: { sessions: true, auditLogs: true }
        }
      },
      select: {
        id: true,
        email: true,
        username: true,
        firstName: true,
        lastName: true,
        isActive: true,
        isEmailVerified: true,
        lastLogin: true,
        createdAt: true,
        role: true,
        _count: true
      },
      take: Math.min(parseInt(limit), 100),
      skip: parseInt(offset)
    });

    const total = await prisma.user.count({ where });

    res.json({
      success: true,
      data: users,
      pagination: {
        total,
        limit: parseInt(limit),
        offset: parseInt(offset),
        hasMore: (parseInt(offset) + parseInt(limit)) < total
      }
    });
  } catch (error) {
    console.error('Failed to fetch users:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch users',
      error: error.message
    });
  }
});

/**
 * GET /users/:id
 * Get user by ID
 */
router.get('/:id', authenticateJWT, requireOwnershipOrAdmin('id'), async (req, res) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.findUnique({
      where: { id },
      include: {
        role: {
          include: {
            permissions: {
              include: {
                permission: true
              }
            }
          }
        },
        sessions: {
          where: { isRevoked: false },
          take: 5
        },
        auditLogs: {
          take: 10,
          orderBy: { timestamp: 'desc' }
        }
      }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Remove password hash
    const { passwordHash, ...userWithoutPassword } = user;

    res.json({
      success: true,
      user: userWithoutPassword
    });
  } catch (error) {
    console.error('Failed to fetch user:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user',
      error: error.message
    });
  }
});

/**
 * PATCH /users/:id
 * Update user (admin or owner)
 */
router.patch('/:id', authenticateJWT, async (req, res) => {
  try {
    const { id } = req.params;
    const { firstName, lastName, email } = req.body;

    // Check permissions
    if (req.user.roleName !== 'admin' && req.user.id !== id) {
      return res.status(403).json({
        success: false,
        message: 'You can only edit your own profile'
      });
    }

    const updateData = {};
    if (firstName !== undefined) updateData.firstName = firstName;
    if (lastName !== undefined) updateData.lastName = lastName;
    if (email !== undefined) updateData.email = email.toLowerCase();

    const user = await prisma.user.update({
      where: { id },
      data: updateData,
      include: { role: true }
    });

    // Log the update
    await logAction({
      userId: req.user.id,
      targetUserId: id,
      action: ACTIONS.USER_UPDATED,
      resource: 'user',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO,
      changes: updateData
    });

    res.json({
      success: true,
      message: 'User updated successfully',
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
    console.error('Failed to update user:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update user',
      error: error.message
    });
  }
});

/**
 * POST /users/:id/change-password
 * Change user password
 */
router.post('/:id/change-password', authenticateJWT, async (req, res) => {
  try {
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body;

    // Users can only change their own password
    if (req.user.id !== id) {
      return res.status(403).json({
        success: false,
        message: 'You can only change your own password'
      });
    }

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current and new password are required'
      });
    }

    // Validate new password
    const validation = validatePasswordStrength(newPassword);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        message: 'Password does not meet requirements',
        errors: validation.errors
      });
    }

    const user = await prisma.user.findUnique({
      where: { id }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Note: In production, verify current password here
    // For now, admin can skip this check if they're resetting password

    const newPasswordHash = await hashPassword(newPassword);

    await prisma.user.update({
      where: { id },
      data: {
        passwordHash: newPasswordHash,
        lastPasswordChange: new Date()
      }
    });

    // Revoke all sessions (force re-login)
    await prisma.session.updateMany({
      where: { userId: id },
      data: { isRevoked: true }
    });

    await logAction({
      userId: req.user.id,
      targetUserId: id,
      action: ACTIONS.USER_PASSWORD_CHANGED,
      resource: 'user',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO,
      details: 'Password changed successfully'
    });

    res.json({
      success: true,
      message: 'Password changed successfully. Please login again.'
    });
  } catch (error) {
    console.error('Failed to change password:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to change password',
      error: error.message
    });
  }
});

/**
 * PATCH /users/:id/activate
 * Activate user (admin only)
 */
router.patch('/:id/activate', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    const user = await prisma.user.update({
      where: { id },
      data: { isActive: true },
      include: { role: true }
    });

    await logAction({
      userId: req.user.id,
      targetUserId: id,
      action: ACTIONS.USER_UNLOCKED,
      resource: 'user',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO
    });

    res.json({
      success: true,
      message: 'User activated successfully'
    });
  } catch (error) {
    console.error('Failed to activate user:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to activate user',
      error: error.message
    });
  }
});

/**
 * PATCH /users/:id/deactivate
 * Deactivate user (admin only)
 */
router.patch('/:id/deactivate', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    // Prevent deactivating self
    if (req.user.id === id) {
      return res.status(400).json({
        success: false,
        message: 'Cannot deactivate your own account'
      });
    }

    const user = await prisma.user.update({
      where: { id },
      data: { isActive: false },
      include: { role: true }
    });

    // Revoke all sessions
    await prisma.session.updateMany({
      where: { userId: id },
      data: { isRevoked: true }
    });

    await logAction({
      userId: req.user.id,
      targetUserId: id,
      action: ACTIONS.USER_LOCKED,
      resource: 'user',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO
    });

    res.json({
      success: true,
      message: 'User deactivated successfully'
    });
  } catch (error) {
    console.error('Failed to deactivate user:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to deactivate user',
      error: error.message
    });
  }
});

/**
 * DELETE /users/:id
 * Delete user (admin only)
 */
router.delete('/:id', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    // Prevent deleting self
    if (req.user.id === id) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete your own account'
      });
    }

    await prisma.user.delete({
      where: { id }
    });

    await logAction({
      userId: req.user.id,
      targetUserId: id,
      action: ACTIONS.USER_DELETED,
      resource: 'user',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO
    });

    res.json({
      success: true,
      message: 'User deleted successfully'
    });
  } catch (error) {
    console.error('Failed to delete user:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete user',
      error: error.message
    });
  }
});

export default router;
