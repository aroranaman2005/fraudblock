import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';

const router = express.Router();
const prisma = new PrismaClient();

// Predefined consent texts
const CONSENT_TEXTS = {
  terms: `
Terms of Service & Conditions

By using FraudBlock AI, you agree to:
- Comply with all applicable laws and regulations
- Use the platform only for authorized purposes
- Not attempt to gain unauthorized access
- Respect intellectual property rights
- Report security vulnerabilities responsibly

Last updated: March 29, 2026
  `,
  privacy: `
Privacy & Data Protection Agreement

Your data will be:
- Processed securely with encryption
- Accessed only by authorized personnel
- Stored temporarily for analysis purposes
- Anonymized in reports where applicable
- Never shared with third parties without consent

Last updated: March 29, 2026
  `,
  data_usage: `
Data Usage Consent

You consent to:
- Analysis of transaction data for fraud detection
- Machine learning model training (anonymized data)
- Audit logging of your account activities
- Statistical reporting on platform usage
- Security monitoring for threat detection

Note: Sensitive personal data (passwords, etc.) are never logged.

Last updated: March 29, 2026
  `
};

// ============================================================================
// PUBLIC ENDPOINTS (Accessible during login flow)
// ============================================================================

/**
 * GET /api/consent/text/:type
 * Get consent text for a specific type (for login page display)
 */
router.get('/text/:type', (req, res) => {
  const { type } = req.params;

  if (!CONSENT_TEXTS[type]) {
    return res.status(400).json({
      success: false,
      message: 'Invalid consent type'
    });
  }

  res.json({
    success: true,
    type,
    text: CONSENT_TEXTS[type]
  });
});

/**
 * POST /api/consent/submit
 * Submit consent during registration (before login)
 */
router.post('/submit', async (req, res) => {
  const { userId, email, consentAccepted, consentType } = req.body;

  if (!email || consentType === undefined) {
    return res.status(400).json({
      success: false,
      message: 'Email and consentType are required'
    });
  }

  try {
    // Check if user exists
    const user = await prisma.user.findUnique({
      where: { email }
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Create or update consent record
    const consent = await prisma.consent.create({
      data: {
        userId: user.id,
        type: consentType,
        consentText: CONSENT_TEXTS[consentType],
        status: 'pending'  // Always create as pending for admin review
      }
    });

    // Log consent action
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'consent_submitted',
        resource: 'consent',
        resourceId: consent.id,
        ipAddress: req.ip || 'unknown',
        userAgent: req.get('user-agent'),
        method: 'POST',
        endpoint: '/api/consent/submit',
        details: `Consent type: ${consentType}, Status: ${consent.status}`,
        severity: 'info'
      }
    });

    res.status(201).json({
      success: true,
      message: 'Consent submitted successfully',
      consent: {
        id: consent.id,
        status: consent.status,
        type: consentType
      }
    });
  } catch (error) {
    console.error('Consent submission error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to submit consent',
      error: error.message
    });
  }
});

// ============================================================================
// PROTECTED ENDPOINTS (Require authentication)
// ============================================================================

/**
 * GET /api/consent/my-consents
 * Get current user's consent status
 */
router.get('/my-consents', authenticateJWT, async (req, res) => {
  try {
    const consents = await prisma.consent.findMany({
      where: { userId: req.user.id },
      select: {
        id: true,
        type: true,
        status: true,
        requestedAt: true,
        approvedAt: true,
        approvalReason: true
      }
    });

    res.json({
      success: true,
      consents,
      pendingCount: consents.filter(c => c.status === 'pending').length
    });
  } catch (error) {
    console.error('Fetch consents error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch consents',
      error: error.message
    });
  }
});

// ============================================================================
// ADMIN ENDPOINTS
// ============================================================================

/**
 * GET /api/consent/admin/pending
 * Get all pending consents (admin only)
 */
router.get('/admin/pending', authenticateJWT, requireRole(['admin']), async (req, res) => {
  try {
    const pendingConsents = await prisma.consent.findMany({
      where: { status: 'pending' },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            username: true,
            role: {
              select: {
                id: true,
                name: true,
                description: true
              }
            },
            createdAt: true
          }
        }
      },
      orderBy: { requestedAt: 'asc' }
    });

    res.json({
      success: true,
      consents: pendingConsents,
      total: pendingConsents.length
    });
  } catch (error) {
    console.error('Fetch pending consents error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch pending consents',
      error: error.message
    });
  }
});

/**
 * GET /api/consent/admin/all
 * Get all consents with filters (admin only)
 */
router.get('/admin/all', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { status, type, userId, limit = 50, offset = 0 } = req.query;

  try {
    const where = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (userId) where.userId = userId;

    const [consents, total] = await Promise.all([
      prisma.consent.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              role: { select: { name: true } }
            }
          }
        },
        orderBy: { requestedAt: 'desc' },
        take: parseInt(limit),
        skip: parseInt(offset)
      }),
      prisma.consent.count({ where })
    ]);

    res.json({
      success: true,
      consents,
      total,
      limit: parseInt(limit),
      offset: parseInt(offset)
    });
  } catch (error) {
    console.error('Fetch consents error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch consents',
      error: error.message
    });
  }
});

/**
 * PATCH /api/consent/admin/:consentId/approve
 * Approve a consent request (admin only)
 */
router.patch('/admin/:consentId/approve', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { consentId } = req.params;
  const { reason, notes } = req.body;

  try {
    const consent = await prisma.consent.findUnique({
      where: { id: consentId },
      include: { user: true }
    });

    if (!consent) {
      return res.status(404).json({
        success: false,
        message: 'Consent not found'
      });
    }

    if (consent.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot approve a consent that is already ${consent.status}`
      });
    }

    // Update consent
    const updatedConsent = await prisma.consent.update({
      where: { id: consentId },
      data: {
        status: 'accepted',
        approvedAt: new Date(),
        approvedBy: req.user.id,
        approvalReason: reason || 'Approved by admin',
        approvalNotes: notes
      }
    });

    // Log approval
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        targetUserId: consent.userId,
        action: 'consent_approved',
        resource: 'consent',
        resourceId: consentId,
        ipAddress: req.ip || 'unknown',
        userAgent: req.get('user-agent'),
        method: 'PATCH',
        endpoint: '/api/consent/admin/:consentId/approve',
        details: `Admin approved consent for user ${consent.user.email}. Type: ${consent.type}. Reason: ${reason}`,
        severity: 'info'
      }
    });

    res.json({
      success: true,
      message: 'Consent approved successfully',
      consent: {
        id: updatedConsent.id,
        status: updatedConsent.status,
        approvedAt: updatedConsent.approvedAt
      }
    });
  } catch (error) {
    console.error('Approve consent error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to approve consent',
      error: error.message
    });
  }
});

/**
 * PATCH /api/consent/admin/:consentId/reject
 * Reject a consent request (admin only)
 */
router.patch('/admin/:consentId/reject', authenticateJWT, requireRole(['admin']), async (req, res) => {
  const { consentId } = req.params;
  const { reason, notes } = req.body;

  if (!reason) {
    return res.status(400).json({
      success: false,
      message: 'Reason is required for rejection'
    });
  }

  try {
    const consent = await prisma.consent.findUnique({
      where: { id: consentId },
      include: { user: true }
    });

    if (!consent) {
      return res.status(404).json({
        success: false,
        message: 'Consent not found'
      });
    }

    if (consent.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: `Cannot reject a consent that is already ${consent.status}`
      });
    }

    // Update consent
    const updatedConsent = await prisma.consent.update({
      where: { id: consentId },
      data: {
        status: 'rejected',
        approvedAt: new Date(),
        approvedBy: req.user.id,
        approvalReason: reason,
        approvalNotes: notes
      }
    });

    // Log rejection
    await prisma.auditLog.create({
      data: {
        userId: req.user.id,
        targetUserId: consent.userId,
        action: 'consent_rejected',
        resource: 'consent',
        resourceId: consentId,
        ipAddress: req.ip || 'unknown',
        userAgent: req.get('user-agent'),
        method: 'PATCH',
        endpoint: '/api/consent/admin/:consentId/reject',
        details: `Admin rejected consent for user ${consent.user.email}. Type: ${consent.type}. Reason: ${reason}`,
        severity: 'warning'
      }
    });

    res.json({
      success: true,
      message: 'Consent rejected successfully',
      consent: {
        id: updatedConsent.id,
        status: updatedConsent.status,
        approvalReason: updatedConsent.approvalReason
      }
    });
  } catch (error) {
    console.error('Reject consent error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to reject consent',
      error: error.message
    });
  }
});

/**
 * GET /api/consent/admin/stats
 * Get consent statistics (admin only)
 */
router.get('/admin/stats', authenticateJWT, requireRole(['admin']), async (req, res) => {
  try {
    const [total, pending, accepted, rejected] = await Promise.all([
      prisma.consent.count(),
      prisma.consent.count({ where: { status: 'pending' } }),
      prisma.consent.count({ where: { status: 'accepted' } }),
      prisma.consent.count({ where: { status: 'rejected' } })
    ]);

    res.json({
      success: true,
      stats: {
        total,
        pending,
        accepted,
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
