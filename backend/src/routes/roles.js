import express from 'express';
import { PrismaClient } from '@prisma/client';
import { authenticateJWT } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { logAction, ACTIONS, SEVERITY_LEVELS } from '../utils/logger.js';

const router = express.Router();
const prisma = new PrismaClient();

/**
 * GET /roles
 * List all roles
 */
router.get('/', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const roles = await prisma.role.findMany({
      include: {
        permissions: {
          include: {
            permission: true
          }
        },
        _count: {
          select: { users: true }
        }
      }
    });

    res.json({
      success: true,
      data: roles.map(role => ({
        id: role.id,
        name: role.name,
        description: role.description,
        userCount: role._count.users,
        permissions: role.permissions.map(rp => rp.permission),
        createdAt: role.createdAt
      }))
    });
  } catch (error) {
    console.error('Failed to fetch roles:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch roles',
      error: error.message
    });
  }
});

/**
 * POST /roles
 * Create new role (admin only)
 */
router.post('/', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: 'Role name is required'
      });
    }

    const role = await prisma.role.create({
      data: {
        name: name.toLowerCase(),
        description
      }
    });

    await logAction({
      userId: req.user.id,
      action: ACTIONS.ROLE_CREATED,
      resource: 'role',
      resourceId: role.id.toString(),
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 201,
      severity: SEVERITY_LEVELS.INFO,
      changes: { name, description }
    });

    res.status(201).json({
      success: true,
      message: 'Role created successfully',
      data: role
    });
  } catch (error) {
    console.error('Failed to create role:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create role',
      error: error.message
    });
  }
});

/**
 * GET /roles/:id/permissions
 * Get permissions for a role
 */
router.get('/:id/permissions', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;

    const rolePermissions = await prisma.rolePermission.findMany({
      where: { roleId: parseInt(id) },
      include: {
        permission: true
      }
    });

    res.json({
      success: true,
      data: rolePermissions.map(rp => rp.permission)
    });
  } catch (error) {
    console.error('Failed to fetch permissions:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch permissions',
      error: error.message
    });
  }
});

/**
 * POST /roles/:id/permissions
 * Assign permission to role
 */
router.post('/:id/permissions/:permissionId', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id, permissionId } = req.params;

    const rolePermission = await prisma.rolePermission.create({
      data: {
        roleId: parseInt(id),
        permissionId: parseInt(permissionId)
      },
      include: {
        role: true,
        permission: true
      }
    });

    await logAction({
      userId: req.user.id,
      action: ACTIONS.PERMISSION_ASSIGNED,
      resource: 'role',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 201,
      severity: SEVERITY_LEVELS.INFO,
      changes: {
        permissionId: parseInt(permissionId)
      }
    });

    res.status(201).json({
      success: true,
      message: 'Permission assigned successfully',
      data: rolePermission
    });
  } catch (error) {
    console.error('Failed to assign permission:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to assign permission',
      error: error.message
    });
  }
});

/**
 * DELETE /roles/:id/permissions/:permissionId
 * Remove permission from role
 */
router.delete('/:id/permissions/:permissionId', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { id, permissionId } = req.params;

    await prisma.rolePermission.deleteMany({
      where: {
        roleId: parseInt(id),
        permissionId: parseInt(permissionId)
      }
    });

    await logAction({
      userId: req.user.id,
      action: ACTIONS.PERMISSION_REVOKED,
      resource: 'role',
      resourceId: id,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 200,
      severity: SEVERITY_LEVELS.INFO,
      changes: {
        permissionId: parseInt(permissionId)
      }
    });

    res.json({
      success: true,
      message: 'Permission removed successfully'
    });
  } catch (error) {
    console.error('Failed to remove permission:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to remove permission',
      error: error.message
    });
  }
});

/**
 * GET /roles/permissions/all
 * Get all available permissions
 */
router.get('/permissions/all', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const permissions = await prisma.permission.findMany({
      orderBy: [
        { resource: 'asc' },
        { action: 'asc' }
      ]
    });

    res.json({
      success: true,
      data: permissions
    });
  } catch (error) {
    console.error('Failed to fetch permissions:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch permissions',
      error: error.message
    });
  }
});

/**
 * POST /roles/permissions
 * Create new permission
 */
router.post('/permissions', authenticateJWT, requireRole('admin'), async (req, res) => {
  try {
    const { name, description, resource, action } = req.body;

    if (!name || !resource || !action) {
      return res.status(400).json({
        success: false,
        message: 'Name, resource, and action are required'
      });
    }

    const permission = await prisma.permission.create({
      data: {
        name,
        description,
        resource: resource.toLowerCase(),
        action: action.toLowerCase()
      }
    });

    await logAction({
      userId: req.user.id,
      action: 'permission_created',
      resource: 'permission',
      resourceId: permission.id.toString(),
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
      method: req.method,
      endpoint: req.originalUrl,
      statusCode: 201,
      severity: SEVERITY_LEVELS.INFO
    });

    res.status(201).json({
      success: true,
      message: 'Permission created successfully',
      data: permission
    });
  } catch (error) {
    console.error('Failed to create permission:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create permission',
      error: error.message
    });
  }
});

export default router;
