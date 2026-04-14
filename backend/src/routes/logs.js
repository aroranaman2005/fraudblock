import express from 'express';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole, requirePermission } from '../middleware/rbac.js';
import { getAuditLogs, getAuditLogsCount, exportAuditLogs } from '../utils/logger.js';

const router = express.Router();

/**
 * GET /logs
 * Get audit logs (admin only for security)
 * Query params: userId, action, resource, severity, startDate, endDate, limit, offset
 */
router.get('/', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const {
      userId,
      action,
      resource,
      severity,
      startDate,
      endDate,
      limit = 50,
      offset = 0
    } = req.query;

    const logs = await getAuditLogs({
      userId,
      action,
      resource,
      severity,
      startDate,
      endDate,
      limit: Math.min(parseInt(limit), 100),
      offset: parseInt(offset)
    });

    const total = await getAuditLogsCount({
      userId,
      action,
      resource,
      severity,
      startDate,
      endDate
    });

    res.json({
      success: true,
      data: logs,
      pagination: {
        total,
        limit: parseInt(limit),
        offset: parseInt(offset),
        hasMore: (parseInt(offset) + parseInt(limit)) < total
      }
    });
  } catch (error) {
    console.error('Failed to fetch logs:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch logs',
      error: error.message
    });
  }
});

/**
 * GET /logs/:id
 * Get single audit log details
 */
router.get('/:id', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    // Note: In production, use Prisma to fetch single log
    res.json({
      success: true,
      message: 'Implement single log fetch with Prisma'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch log',
      error: error.message
    });
  }
});

/**
 * POST /logs/export
 * Export audit logs as JSON
 */
router.post('/export', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { startDate, endDate, format = 'json' } = req.body;

    const logs = await exportAuditLogs({
      startDate,
      endDate
    });

    if (format === 'csv') {
      // Convert to CSV format
      const csv = convertLogsToCSV(logs);
      res.set({
        'Content-Type': 'text/csv',
        'Content-Disposition': 'attachment; filename="audit_logs.csv"'
      });
      res.send(csv);
    } else {
      res.set({
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="audit_logs.json"'
      });
      res.json(logs);
    }
  } catch (error) {
    console.error('Failed to export logs:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to export logs',
      error: error.message
    });
  }
});

/**
 * GET /logs/user/:userId
 * Get logs for specific user
 */
router.get('/user/:userId', authenticateJWT, async (req, res) => {
  try {
    const { userId } = req.params;
    const { limit = 50, offset = 0 } = req.query;

    // Users can only view their own logs, admins can view any
    if (req.user.roleName !== 'admin' && req.user.id !== userId) {
      return res.status(403).json({
        success: false,
        message: 'You can only view your own logs'
      });
    }

    const logs = await getAuditLogs({
      userId,
      limit: Math.min(parseInt(limit), 100),
      offset: parseInt(offset)
    });

    res.json({
      success: true,
      data: logs
    });
  } catch (error) {
    console.error('Failed to fetch user logs:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch user logs',
      error: error.message
    });
  }
});

/**
 * GET /logs/stats/summary
 * Get audit log statistics
 */
router.get('/stats/summary', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - parseInt(days));

    const logs = await getAuditLogs({
      startDate,
      limit: 10000
    });

    // Calculate statistics
    const stats = {
      totalLogs: logs.length,
      byAction: {},
      byResource: {},
      bySeverity: {},
      byUser: {},
      loginAttempts: 0,
      failedLogins: 0,
      suspiciousActivities: 0
    };

    logs.forEach(log => {
      stats.byAction[log.action] = (stats.byAction[log.action] || 0) + 1;
      stats.byResource[log.resource] = (stats.byResource[log.resource] || 0) + 1;
      stats.bySeverity[log.severity] = (stats.bySeverity[log.severity] || 0) + 1;
      
      if (log.userId) {
        stats.byUser[log.userId] = (stats.byUser[log.userId] || 0) + 1;
      }

      if (log.action === 'login') stats.loginAttempts++;
      if (log.action === 'login_failed') stats.failedLogins++;
      if (log.severity === 'critical') stats.suspiciousActivities++;
    });

    res.json({
      success: true,
      period: {
        startDate,
        endDate: new Date(),
        days: parseInt(days)
      },
      stats
    });
  } catch (error) {
    console.error('Failed to fetch log statistics:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch statistics',
      error: error.message
    });
  }
});

/**
 * Helper function to convert logs to CSV
 */
function convertLogsToCSV(logs) {
  if (!logs || logs.length === 0) {
    return 'No logs found';
  }

  const headers = ['ID', 'Timestamp', 'User', 'Action', 'Resource', 'IP Address', 'Method', 'Status Code', 'Severity'];
  const rows = logs.map(log => [
    log.id,
    log.timestamp,
    log.user?.email || 'System',
    log.action,
    log.resource,
    log.ipAddress,
    log.method,
    log.statusCode || 'N/A',
    log.severity
  ]);

  const csv = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
  ].join('\n');

  return csv;
}

export default router;
