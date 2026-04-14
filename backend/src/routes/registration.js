import express from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import crypto from 'crypto';

const router = express.Router();
const prisma = new PrismaClient();

/**
 * Generate a random temporary password
 */
function generateTemporaryPassword() {
  return crypto.randomBytes(6).toString('hex').toUpperCase();
}

// ============================================================================
// PUBLIC ENDPOINTS (No authentication required)
// ============================================================================

/**
 * GET /api/registration/roles
 * Get available roles for registration (public endpoint)
 */
router.get('/roles', async (req, res) => {
  try {
    // Only allow developer and client roles for self-registration
    const roles = await prisma.role.findMany({
      where: {
        name: {
          in: ['developer', 'client']
        }
      },
      select: {
        id: true,
        name: true,
        description: true
      }
    });

    res.json({
      success: true,
      roles
    });
  } catch (error) {
    console.error('Fetch roles error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch roles',
      error: error.message
    });
  }
});

/**
 * POST /api/registration/request
 * Submit a new user registration request
 */
router.post('/request', async (req, res) => {
  const { email, firstName, lastName, roleId } = req.body;

  // Validation
  if (!email || !firstName || !lastName || !roleId) {
    return res.status(400).json({
      success: false,
      message: 'Email, firstName, lastName, and roleId are required'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email format'
    });
  }

  try {
    // Check if email already exists in users or pending requests
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'User with this email already exists'
      });
    }

    const existingRequest = await prisma.registrationRequest.findUnique({
      where: { email }
    });
    if (existingRequest && existingRequest.status === 'pending') {
      return res.status(409).json({
        success: false,
        message: 'Registration request for this email is already pending'
      });
    }

    // Verify role exists
    const role = await prisma.role.findUnique({
      where: { id: parseInt(roleId) }
    });
    if (!role) {
      return res.status(400).json({
        success: false,
        message: 'Invalid role selected'
      });
    }

    // Only allow developer and client role requests
    if (!['developer', 'client'].includes(role.name)) {
      return res.status(403).json({
        success: false,
        message: 'Cannot request admin role. Contact system administrator.'
      });
    }

    // Create registration request
    const registrationRequest = await prisma.registrationRequest.create({
      data: {
        email,
        firstName,
        lastName,
        requestedRole: role.id,
        status: 'pending',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
      },
      include: {
        role: {
          select: { id: true, name: true, description: true }
        }
      }
    });

    res.status(201).json({
      success: true,
      message: 'Registration request submitted successfully. An administrator will review your request.',
      request: {
        id: registrationRequest.id,
        email: registrationRequest.email,
        status: registrationRequest.status,
        roleRequested: registrationRequest.role.name,
        requestedAt: registrationRequest.requestedAt
      }
    });
  } catch (error) {
    console.error('Registration request error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to submit registration request',
      error: error.message
    });
  }
});

/**
 * GET /api/registration/status/:email
 * Check registration request status (public, for user reference)
 */
router.get('/status/:email', async (req, res) => {
  const { email } = req.params;

  try {
    const request = await prisma.registrationRequest.findUnique({
      where: { email },
      select: {
        id: true,
        status: true,
        requestedAt: true,
        role: { select: { name: true } },
        reviewReason: true
      }
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: 'No registration request found for this email'
      });
    }

    res.json({
      success: true,
      requestStatus: request.status,
      roleRequested: request.role.name,
      requestedAt: request.requestedAt,
      reviewReason: request.reviewReason || null
    });
  } catch (error) {
    console.error('Status check error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to check registration status',
      error: error.message
    });
  }
});

// ============================================================================
// PROTECTED ENDPOINTS (Require authentication)
// ============================================================================

/**
 * GET /api/registration/admin/pending
 * Get all pending registration requests (admin only)
 */
router.get('/admin/pending', authenticateJWT, requireRole(['admin']), async (req, res) => {
  try {
    const requests = await prisma.registrationRequest.findMany({
      where: { status: 'pending' },
      include: {
        role: {
          select: { id: true, name: true, description: true }
        }
      },
      orderBy: { requestedAt: 'asc' }
    });

    res.json({
      success: true,
      requests,
      total: requests.length
    });
  } catch (error) {
    console.error('Fetch pending requests error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch registration requests',
      error: error.message
    });
  }
});

/**
 * GET /api/registration/admin/all
 * Get all registration requests with filters (admin only)
 */
router.get('/admin/all', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { status, roleId, limit = 50, offset = 0 } = req.query;

  try {
    const where = {};
    if (status) where.status = status;
    if (roleId) where.requestedRole = parseInt(roleId);

    const [requests, total] = await Promise.all([
      prisma.registrationRequest.findMany({
        where,
        include: {
          role: { select: { id: true, name: true } }
        },
        orderBy: { requestedAt: 'desc' },
        take: parseInt(limit),
        skip: parseInt(offset)
      }),
      prisma.registrationRequest.count({ where })
    ]);

    res.json({
      success: true,
      requests,
      total,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Fetch requests error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch requests',
      error: error.message
    });
  }
});

/**
 * PATCH /api/registration/admin/:requestId/approve
 * Approve a registration request and create user (admin only)
 */
router.patch('/admin/:requestId/approve', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { requestId } = req.params;
  const { reason, notes } = req.body;

  if (!reason) {
    return res.status(400).json({
      success: false,
      message: 'Reason is required for approval'
    });
  }

  try {
    const registrationRequest = await prisma.registrationRequest.findUnique({
      where: { id: requestId },
      include: { role: true }
    });

    if (!registrationRequest) {
      return res.status(404).json({
        success: false,
        message: 'Registration request not found'
      });
    }

    if (registrationRequest.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot approve a request that is already ${registrationRequest.status}`
      });
    }

    // Generate temporary password
    const temporaryPassword = generateTemporaryPassword();
    const hashedPassword = await bcrypt.hash(temporaryPassword, 12);

    // Generate username from email
    const username = registrationRequest.email.split('@')[0] + '_' + crypto.randomBytes(2).toString('hex');

    // Create user
    const newUser = await prisma.user.create({
      data: {
        email: registrationRequest.email,
        username,
        firstName: registrationRequest.firstName,
        lastName: registrationRequest.lastName,
        passwordHash: hashedPassword,
        roleId: registrationRequest.requestedRole
      },
      include: {
        role: { select: { id: true, name: true, description: true } }
      }
    });

    // Update registration request
    const updatedRequest = await prisma.registrationRequest.update({
      where: { id: requestId },
      data: {
        status: 'approved',
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
        reviewReason: reason,
        reviewNotes: notes,
        createdUserId: newUser.id,
        temporaryPassword: hashedPassword
      }
    });

    // Log approval
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        targetUserId: newUser.id,
        action: 'registration_approved',
        resource: 'user_registration',
        resourceId: requestId,
        ipAddress: req.ip || 'unknown',
        userAgent: req.get('user-agent'),
        method: 'PATCH',
        endpoint: '/api/registration/admin/:requestId/approve',
        details: `Admin approved registration for ${registrationRequest.email}. Role: ${registrationRequest.role.name}. Reason: ${reason}`,
        severity: 'info'
      }
    });

    res.json({
      success: true,
      message: 'Registration approved and user account created',
      user: {
        id: newUser.id,
        email: newUser.email,
        username: newUser.username,
        firstName: newUser.firstName,
        lastName: newUser.lastName,
        role: newUser.role
      },
      credentials: {
        email: newUser.email,
        temporaryPassword: temporaryPassword,
        note: 'User must change password on first login'
      }
    });
  } catch (error) {
    console.error('Approve registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to approve registration',
      error: error.message
    });
  }
});

/**
 * PATCH /api/registration/admin/:requestId/reject
 * Reject a registration request (admin only)
 */
router.patch('/admin/:requestId/reject', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { requestId } = req.params;
  const { reason, notes } = req.body;

  if (!reason) {
    return res.status(400).json({
      success: false,
      message: 'Reason is required for rejection'
    });
  }

  try {
    const registrationRequest = await prisma.registrationRequest.findUnique({
      where: { id: requestId }
    });

    if (!registrationRequest) {
      return res.status(404).json({
        success: false,
        message: 'Registration request not found'
      });
    }

    if (registrationRequest.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot reject a request that is already ${registrationRequest.status}`
      });
    }

    // Update registration request
    const updatedRequest = await prisma.registrationRequest.update({
      where: { id: requestId },
      data: {
        status: 'rejected',
        reviewedAt: new Date(),
        reviewedBy: req.user.id,
        reviewReason: reason,
        reviewNotes: notes
      }
    });

    // Log rejection
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        action: 'registration_rejected',
        resource: 'user_registration',
        resourceId: requestId,
        ipAddress: req.ip || 'unknown',
        userAgent: req.get('user-agent'),
        method: 'PATCH',
        endpoint: '/api/registration/admin/:requestId/reject',
        details: `Admin rejected registration for ${registrationRequest.email}. Reason: ${reason}`,
        severity: 'warning'
      }
    });

    res.json({
      success: true,
      message: 'Registration request rejected',
      request: {
        id: updatedRequest.id,
        email: updatedRequest.email,
        status: updatedRequest.status,
        rejectionReason: reason
      }
    });
  } catch (error) {
    console.error('Reject registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to reject registration',
      error: error.message
    });
  }
});

/**
 * GET /api/registration/admin/stats
 * Get registration request statistics (admin only)
 */
router.get('/admin/stats', authenticateJWT, requireRole(['admin']), async (req, res) => {
  try {
    const [total, pending, approved, rejected] = await Promise.all([
      prisma.registrationRequest.count(),
      prisma.registrationRequest.count({ where: { status: 'pending' } }),
      prisma.registrationRequest.count({ where: { status: 'approved' } }),
      prisma.registrationRequest.count({ where: { status: 'rejected' } })
    ]);

    res.json({
      success: true,
      stats: {
        total,
        pending,
        approved,
        rejected,
        pendingPercentage: total > 0 ? ((pending / total) * 100).toFixed(2) : 0
      }
    });
  } catch (error) {
    console.error('Fetch stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch statistics',
      error: error.message
    });
  }
});

export default router;
