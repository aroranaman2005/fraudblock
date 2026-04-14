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
  // User actions
  USER_LOGIN: 'login',
  USER_LOGOUT: 'logout',
  USER_LOGIN_FAILED: 'login_failed',
  USER_CREATED: 'user_created',
  USER_UPDATED: 'user_updated',
  USER_DELETED: 'user_deleted',
  USER_PASSWORD_CHANGED: 'password_changed',
  USER_LOCKED: 'user_locked',
  USER_UNLOCKED: 'user_unlocked',
  
  // Transaction actions
  TRANSACTION_VIEWED: 'transaction_viewed',
  TRANSACTION_ANALYZED: 'transaction_analyzed',
  TRANSACTION_EXPORTED: 'transaction_exported',
  
  // Role/Permission actions
  ROLE_CREATED: 'role_created',
  ROLE_UPDATED: 'role_updated',
  ROLE_DELETED: 'role_deleted',
  PERMISSION_ASSIGNED: 'permission_assigned',
  PERMISSION_REVOKED: 'permission_revoked',
  
  // System actions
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
    // Don't throw - logging should not break the application
    return null;
  }
};

/**
 * Get audit logs with filtering
 * @param {Object} filters - Filter options
 * @returns {Promise<Array>} Array of audit logs
 */
export const getAuditLogs = async (filters = {}) => {
  const {
    userId = null,
    action = null,
    resource = null,
    severity = null,
    startDate = null,
    endDate = null,
    ipAddress = null,
    limit = 100,
    offset = 0
  } = filters;

  try {
    const where = {};
    
    if (userId) where.userId = userId;
    if (action) where.action = action;
    if (resource) where.resource = resource;
    if (severity) where.severity = severity;
    if (ipAddress) where.ipAddress = ipAddress;
    
    if (startDate || endDate) {
      where.timestamp = {};
      if (startDate) where.timestamp.gte = new Date(startDate);
      if (endDate) where.timestamp.lte = new Date(endDate);
    }

    const logs = await prisma.auditLog.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            firstName: true,
            lastName: true
          }
        },
        targetUser: {
          select: {
            id: true,
            email: true,
            username: true
          }
        }
      },
      orderBy: {
        timestamp: 'desc'
      },
      take: limit,
      skip: offset
    });

    return logs;
  } catch (error) {
    console.error('Failed to retrieve audit logs:', error);
    throw error;
  }
};

/**
 * Get audit logs count
 * @param {Object} filters - Filter options
 * @returns {Promise<number>} Count of matching logs
 */
export const getAuditLogsCount = async (filters = {}) => {
  const {
    userId = null,
    action = null,
    resource = null,
    severity = null,
    startDate = null,
    endDate = null,
    ipAddress = null
  } = filters;

  try {
    const where = {};
    
    if (userId) where.userId = userId;
    if (action) where.action = action;
    if (resource) where.resource = resource;
    if (severity) where.severity = severity;
    if (ipAddress) where.ipAddress = ipAddress;
    
    if (startDate || endDate) {
      where.timestamp = {};
      if (startDate) where.timestamp.gte = new Date(startDate);
      if (endDate) where.timestamp.lte = new Date(endDate);
    }

    return await prisma.auditLog.count({ where });
  } catch (error) {
    console.error('Failed to count audit logs:', error);
    throw error;
  }
};

/**
 * Get user's recent activity
 * @param {string} userId - User ID
 * @param {number} days - Number of days to look back
 * @returns {Promise<Array>} Recent audit logs
 */
export const getUserActivity = async (userId, days = 30) => {
  try {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - days);

    return await getAuditLogs({
      userId,
      startDate
    });
  } catch (error) {
    console.error('Failed to get user activity:', error);
    throw error;
  }
};

/**
 * Export audit logs as JSON
 * @param {Object} filters - Filter options
 * @returns {Promise<Array>} Audit logs
 */
export const exportAuditLogs = async (filters = {}) => {
  try {
    return await getAuditLogs({
      ...filters,
      limit: 10000
    });
  } catch (error) {
    console.error('Failed to export audit logs:', error);
    throw error;
  }
};

/**
 * Clear old audit logs (for data retention policy)
 * @param {number} daysToKeep - Number of days to keep logs
 * @returns {Promise<number>} Number of deleted logs
 */
export const clearOldAuditLogs = async (daysToKeep = 90) => {
  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

    const result = await prisma.auditLog.deleteMany({
      where: {
        timestamp: {
          lt: cutoffDate
        }
      }
    });

    console.log(`Cleared ${result.count} audit logs older than ${daysToKeep} days`);
    return result.count;
  } catch (error) {
    console.error('Failed to clear old audit logs:', error);
    throw error;
  }
};

export default {
  logAction,
  getAuditLogs,
  getAuditLogsCount,
  getUserActivity,
  exportAuditLogs,
  clearOldAuditLogs,
  ACTIONS,
  SEVERITY_LEVELS
};
