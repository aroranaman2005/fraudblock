import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Severity levels for audit logs
 */
export const SEVERITY_LEVELS = {
  INFO: 'info',
  WARNING: 'warning',
  ERROR: 'error',
  CRITICAL: 'critical'
};

/**
 * Actions that can be logged
 */
export const ACTIONS = {
  // User related actions
  USER_LOGIN: 'login',
  USER_LOGOUT: 'logout',
  USER_LOGIN_FAILED: 'login_failed',
  USER_CREATED: 'user_created',
  USER_UPDATED: 'user_updated',
  USER_DELETED: 'user_deleted',
  USER_PASSWORD_CHANGED: 'password_changed',
  USER_LOCKED: 'user_locked',
  USER_UNLOCKED: 'user_unlocked',
  
  // Transaction related actions
  TRANSACTION_VIEWED: 'transaction_viewed',
  TRANSACTION_ANALYZED: 'transaction_analyzed',
  TRANSACTION_EXPORTED: 'transaction_exported',
  
  // Role/Permission related actions
  ROLE_CREATED: 'role_created',
  ROLE_UPDATED: 'role_updated',
  ROLE_DELETED: 'role_deleted',
  PERMISSION_ASSIGNED: 'permission_assigned',
  PERMISSION_REVOKED: 'permission_revoked',
  
  // System related actions
  SYSTEM_ERROR: 'system_error',
  UNAUTHORIZED_ACCESS: 'unauthorized_access',
  SUSPICIOUS_ACTIVITY: 'suspicious_activity'
};

/**
 * Log action to database
 * @param {Object} options - Logging options
 * @returns {Promise<Object>} Created audit log entry
 */
export const logAction = async (options) => {
  const {
    userId = null,
    targetUserId = null,
    action,
    resource,
    resourceId = null,
    changes = null,
    ipAddress,
    userAgent = null,
    method,
    endpoint,
    statusCode = null,
    severity = SEVERITY_LEVELS.INFO,
    details = null,
    errorMessage = null
  } = options;

  try {
    const auditLog = await prisma.auditLog.create({
      data: {
        userId,
        targetUserId,
        action,
        resource,
        resourceId,
        changes: changes ? JSON.stringify(changes) : null,
        ipAddress,
        userAgent,
        method,
        endpoint,
        statusCode,
        severity,
        details,
        errorMessage
      }
    });

    return auditLog;
  } catch (error) {
    console.error('Failed to create audit log:', error);
    // Won't throw - logging should not break the application
    return null;
  }
};

export default {
  logAction,
  ACTIONS,
  SEVERITY_LEVELS
};
