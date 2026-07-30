import { logAction, SEVERITY_LEVELS } from '../utils/logger.js';

/**
 * HTTP request logging middleware
 * Logs all incoming requests and responses
 */
export const requestLogger = async (req, res, next) => {
  // Capture start time
  const startTime = Date.now();
  const originalUrl = req.originalUrl;
  const method = req.method;

  // Capture original send function
  const originalSend = res.send.bind(res);

  // Override send function to capture response
  res.send = function (data) {
    const duration = Date.now() - startTime;
    const statusCode = res.statusCode;

    // Restore immediately to avoid any recursion
    res.send = originalSend;

    // Skip logging for health checks and internal endpoints
    const skipPaths = ['/health', '/liveness', '/readiness'];
    const shouldSkip = skipPaths.some(path => req.path.startsWith(path));

    if (!shouldSkip) {
      // Determine severity based on status code
      let severity = SEVERITY_LEVELS.INFO;
      if (statusCode >= 400 && statusCode < 500) {
        severity = SEVERITY_LEVELS.WARNING;
      } else if (statusCode >= 500) {
        severity = SEVERITY_LEVELS.ERROR;
      }

      // Log the request (async, don't await to avoid blocking)
      logAction({
        userId: req.user?.id || null,
        action: 'api_request',
        resource: req.path.split('/')[2] || 'api',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        method: method,
        endpoint: originalUrl,
        statusCode: statusCode,
        severity: severity,
        details: `${method} ${originalUrl} completed in ${duration}ms`,
        changes: {
          duration: duration,
          userAgent: req.get('user-agent')
        }
      }).catch(err => {
        console.error('Failed to log request:', err);
      });
    }

    // Call the original send
    return originalSend(data);
  };

  next();
};

/**
 * Error logging middleware
 * Logs all errors to database
 */
export const errorLogger = async (err, req, res, next) => {
  const statusCode = err.statusCode || res.statusCode || 500;

  // Log error to database
  await logAction({
    userId: req.user?.id || null,
    action: 'system_error',
    resource: req.path.split('/')[2] || 'api',
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
    method: req.method,
    endpoint: req.originalUrl,
    statusCode: statusCode,
    severity: statusCode >= 500 ? SEVERITY_LEVELS.ERROR : SEVERITY_LEVELS.WARNING,
    errorMessage: err.message,
    details: err.stack,
    changes: {
      name: err.name,
      code: err.code
    }
  }).catch(err => {
    console.error('Failed to log error:', err);
  });

  next(err);
};

/**
 * Audit log middleware for sensitive operations
 * Logs data changes for compliance and auditing
 */
export const auditDataChanges = (options = {}) => {
  return async (req, res, next) => {
    const { 
      logRequestBody = false, 
      logResponseBody = false,
      sensitiveFields = ['password', 'passwordHash', 'token', 'refreshToken', 'creditCard']
    } = options;

    // Capture request body if enabled
    let requestBodySnapshot = null;
    if (logRequestBody && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
      const body = { ...req.body };
      
      // Remove sensitive fields
      sensitiveFields.forEach(field => {
        if (body[field]) {
          body[field] = '[REDACTED]';
        }
      });
      
      requestBodySnapshot = body;
    }

    // Capture original send function
    const originalSend = res.send.bind(res);

    res.send = function (data) {
      if (logResponseBody && res.statusCode >= 200 && res.statusCode < 300) {
        try {
          const responseBody = typeof data === 'string' ? JSON.parse(data) : data;
          
          // Log the change
          logAction({
            userId: req.user?.id || null,
            action: `${req.method.toLowerCase()}_${req.path.split('/')[2]}`,
            resource: req.path.split('/')[2] || 'api',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
            method: req.method,
            endpoint: req.originalUrl,
            statusCode: res.statusCode,
            severity: SEVERITY_LEVELS.INFO,
            changes: {
              requestBody: requestBodySnapshot,
              responseStatus: res.statusCode
            }
          }).catch(err => {
            console.error('Failed to log audit change:', err);
          });
        } catch (err) {
          console.error('Error parsing response for audit:', err);
        }
      }

      res.send = originalSend;
      return originalSend(data);
    };

    next();
  };
};

/**
 * Performance monitoring middleware
 * Tracks API response times
 */
export const performanceMonitor = (req, res, next) => {
  const startTime = process.hrtime.bigint();  // more accurate than

  res.on('finish', () => {
    const endTime = process.hrtime.bigint();
    const duration = Number(endTime - startTime) / 1000000; // Convert to ms

    // Log slow requests
    const slowRequestThreshold = 1000; // 1 second

    if (duration > slowRequestThreshold) {
      logAction({
        userId: req.user?.id || null,
        action: 'slow_request',
        resource: req.path.split('/')[2] || 'api',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        method: req.method,
        endpoint: req.originalUrl,
        statusCode: res.statusCode,
        severity: SEVERITY_LEVELS.WARNING,
        details: `Slow request detected: ${duration.toFixed(2)}ms`,
        changes: {
          duration: duration
        }
      }).catch(err => {
        console.error('Failed to log performance warning:', err);
      });
    }
  });

  next();
};

export default {
  requestLogger,
  errorLogger,
  auditDataChanges,
  performanceMonitor
};
