import { logAction, ACTIONS, SEVERITY_LEVELS } from '../utils/logger.js';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Role-based access control middleware
 * Checks if user has required permission
 * @param {string} resource - Resource name (e.g., 'transactions', 'users')
 * @param {string} action - Action name (e.g., 'read', 'write', 'delete')
 * @returns {Function} Middleware function
 */
export const requirePermission = (resource, action) => {
  return async (req, res, next) => {
    try {
      // Check if user is authenticated
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required',
          code: 'NOT_AUTHENTICATED'
        });
      }

      // Check if user has required permission
      const hasPermission = req.user.permissions.some(
        perm => perm.resource === resource && perm.action === action
      );

      if (!hasPermission) {
        // Log unauthorized access attempt
        await logAction({
          userId: req.user.id,
          action: ACTIONS.UNAUTHORIZED_ACCESS,
          resource,
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          method: req.method,
          endpoint: req.originalUrl,
          statusCode: 403,
          severity: SEVERITY_LEVELS.WARNING,
          details: `Attempted to ${action} ${resource} without permission`
        });

        return res.status(403).json({
          success: false,
          message: `Missing required permission: ${action} ${resource}`,
          code: 'INSUFFICIENT_PERMISSIONS',
          requiredPermission: {
            resource,
            action
          }
        });
      }

      next();
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Permission check failed',
        error: error.message
      });
    }
  };
};

/**
 * Role-based access control middleware
 * Checks if user has one of the required roles
 * @param {string|Array<string>} roles - Role name(s)
 * @returns {Function} Middleware function
 */
export const requireRole = (roles) => {
  const roleArray = Array.isArray(roles) ? roles : [roles];

  return async (req, res, next) => {
    try {
      // Check if user is authenticated
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required',
          code: 'NOT_AUTHENTICATED'
        });
      }

      // Check if user's role is in allowed roles
      if (!roleArray.includes(req.user.roleName)) {
        // Log unauthorized access attempt
        await logAction({
          userId: req.user.id,
          action: ACTIONS.UNAUTHORIZED_ACCESS,
          resource: 'role_access',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          method: req.method,
          endpoint: req.originalUrl,
          statusCode: 403,
          severity: SEVERITY_LEVELS.WARNING,
          details: `User role '${req.user.roleName}' not in allowed roles: ${roleArray.join(', ')}`
        });

        return res.status(403).json({
          success: false,
          message: `Access denied. Required roles: ${roleArray.join(', ')}`,
          code: 'INSUFFICIENT_ROLE',
          requiredroles: roleArray,
          userRole: req.user.roleName
        });
      }

      next();
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Role check failed',
        error: error.message
      });
    }
  };
};

/**
 * Multi-permission check middleware
 * Checks if user has ALL required permissions
 * @param {Array<{resource: string, action: string}>} requiredPermissions
 * @returns {Function} Middleware function
 */
export const requirePermissions = (requiredPermissions) => {
  return async (req, res, next) => {
    try {
      // Check if user is authenticated
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required',
          code: 'NOT_AUTHENTICATED'
        });
      }

      // Check if user has all required permissions
      const hasAllPermissions = requiredPermissions.every(required =>
        req.user.permissions.some(
          perm => perm.resource === required.resource && perm.action === required.action
        )
      );

      if (!hasAllPermissions) {
        // Log unauthorized access attempt
        await logAction({
          userId: req.user.id,
          action: ACTIONS.UNAUTHORIZED_ACCESS,
          resource: 'permissions',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          method: req.method,
          endpoint: req.originalUrl,
          statusCode: 403,
          severity: SEVERITY_LEVELS.WARNING,
          details: `User missing required permissions: ${JSON.stringify(requiredPermissions)}`
        });

        return res.status(403).json({
          success: false,
          message: 'Missing required permissions',
          code: 'INSUFFICIENT_PERMISSIONS',
          missingPermissions: requiredPermissions
        });
      }

      next();
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Permission check failed',
        error: error.message
      });
    }
  };
};

/**
 * Check if user is accessing only their own data
 * @param {string} paramName - Request param name containing user ID
 * @returns {Function} Middleware function
 */
export const requireOwnershipOrAdmin = (paramName = 'userId') => {
  return async (req, res, next) => {
    try {
      const targetUserId = req.params[paramName];

      // Admins can access any user's data
      if (req.user.roleName === 'admin') {
        return next();
      }

      // Users can only access their own data
      if (req.user.id !== targetUserId) {
        await logAction({
          userId: req.user.id,
          targetUserId,
          action: ACTIONS.UNAUTHORIZED_ACCESS,
          resource: 'user',
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
          method: req.method,
          endpoint: req.originalUrl,
          statusCode: 403,
          severity: SEVERITY_LEVELS.WARNING,
          details: `User attempted to access another user's data`
        });

        return res.status(403).json({
          success: false,
          message: 'Access denied. Users can only access their own data',
          code: 'OWNERSHIP_REQUIRED'
        });
      }

      next();
    } catch (error) {
      res.status(500).json({
        success: false,
        message: 'Ownership check failed',
        error: error.message
      });
    }
  };
};

export default {
  requirePermission,
  requireRole,
  requirePermissions,
  requireOwnershipOrAdmin
};
