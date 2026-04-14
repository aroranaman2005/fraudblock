# Production Authentication System - Quick Start Implementation

## STEP 1: Install Dependencies

```bash
cd backend
npm install bcryptjs jsonwebtoken nodemailer dotenv cors uuid
npm install -D prisma @prisma/client
```

---

## STEP 2: Update Prisma Schema

**File: `backend/prisma/schema.prisma`**

Replace with the complete schema provided in the roadmap document.

Run migration:
```bash
npx prisma migrate dev --name init_auth_system
npx prisma generate
```

---

## STEP 3: Core Utilities

### 3.1 Password Hashing Utility
**File: `backend/src/utils/bcrypt.js`**

```javascript
import bcrypt from 'bcryptjs';

export const hashPassword = async (password) => {
  const salt = await bcrypt.genSalt(10);
  return await bcrypt.hash(password, salt);
};

export const comparePasswords = async (password, hashedPassword) => {
  return await bcrypt.compare(password, hashedPassword);
};

export default { hashPassword, comparePasswords };
```

### 3.2 Input Validators
**File: `backend/src/utils/validators.js`**

```javascript
export const validateEmail = (email) => {
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(email);
};

export const validatePassword = (password) => {
  // At least 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
  const re = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
  return re.test(password);
};

export const validatePhoneNumber = (phone) => {
  const re = /^[\d\s\-\+\(\)]+$/;
  return re.test(phone) && phone.replace(/\D/g, '').length >= 10;
};

export default {
  validateEmail,
  validatePassword,
  validatePhoneNumber
};
```

### 3.3 Enhanced JWT Utility
**File: `backend/src/utils/jwt.js`**

```javascript
import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-key-change-in-production';
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'your-refresh-secret-key-change-in-production';

export const generateAccessToken = (userId, email, role, permissions = []) => {
  return jwt.sign(
    {
      id: userId,
      email,
      role,
      permissions
    },
    JWT_SECRET,
    {
      expiresIn: '15m',
      algorithm: 'HS256',
      issuer: 'production-auth',
      audience: 'api'
    }
  );
};

export const generateRefreshToken = (userId) => {
  return jwt.sign(
    { id: userId, type: 'refresh' },
    JWT_REFRESH_SECRET,
    {
      expiresIn: '7d',
      algorithm: 'HS256',
      issuer: 'production-auth'
    }
  );
};

export const verifyAccessToken = (token) => {
  try {
    return jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: 'production-auth'
    });
  } catch (error) {
    throw new Error(`Invalid or expired token: ${error.message}`);
  }
};

export const verifyRefreshToken = (token) => {
  try {
    return jwt.verify(token, JWT_REFRESH_SECRET, {
      algorithms: ['HS256'],
      issuer: 'production-auth'
    });
  } catch (error) {
    throw new Error(`Invalid or expired refresh token: ${error.message}`);
  }
};

export const decodeToken = (token) => {
  return jwt.decode(token);
};

export default {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  decodeToken
};
```

---

## STEP 4: Middleware

### 4.1 Authentication Middleware
**File: `backend/src/middleware/authMiddleware.js`**

```javascript
import { verifyAccessToken, extractTokenFromHeader } from '../utils/jwt.js';

export const authMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const token = extractTokenFromHeader(authHeader);

    if (!token) {
      return res.status(401).json({ error: 'Access token required' });
    }

    const decoded = verifyAccessToken(token);
    req.user = decoded;
    next();
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
};

export default authMiddleware;
```

### 4.2 RBAC Middleware
**File: `backend/src/middleware/rbacMiddleware.js`**

```javascript
export const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ 
        error: 'Access denied. Required roles: ' + allowedRoles.join(', ')
      });
    }

    next();
  };
};

export const requirePermission = (requiredPermissions) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const userPermissions = req.user.permissions || [];
    const hasPermission = requiredPermissions.some(perm => 
      userPermissions.includes(perm)
    );

    if (!hasPermission) {
      return res.status(403).json({ 
        error: 'Insufficient permissions. Required: ' + requiredPermissions.join(', ')
      });
    }

    next();
  };
};

export default { requireRole, requirePermission };
```

### 4.3 Audit Middleware
**File: `backend/src/middleware/auditMiddleware.js`**

```javascript
import { prisma } from '../db.js';

export const auditMiddleware = async (req, res, next) => {
  const originalSend = res.send;

  res.send = function(data) {
    // Log sensitive operations
    if (req.method !== 'GET' && req.user) {
      const sensitiveRoutes = ['/auth/', '/users/', '/roles/', '/permissions/'];
      const isSensitive = sensitiveRoutes.some(route => 
        req.path.startsWith(route)
      );

      if (isSensitive) {
        const statusCode = res.statusCode;
        const success = statusCode >= 200 && statusCode < 300;

        prisma.auditLog.create({
          data: {
            userId: req.user.id,
            action: `${req.method}_${req.path}`,
            resource: req.path.split('/')[2]?.toUpperCase() || 'OTHER',
            ipAddress: req.ip,
            userAgent: req.get('user-agent'),
            status: success ? 'SUCCESS' : 'FAILURE',
            changes: req.body || null
          }
        }).catch(err => console.error('Audit log error:', err));
      }
    }

    res.send = originalSend;
    return res.send(data);
  };

  next();
};

export default auditMiddleware;
```

---

## STEP 5: Services

### 5.1 Auth Service
**File: `backend/src/services/authService.js`**

```javascript
import { prisma } from '../db.js';
import { hashPassword, comparePasswords } from '../utils/bcrypt.js';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../utils/jwt.js';
import { validateEmail, validatePassword } from '../utils/validators.js';

export const registerUser = async (email, password, firstName, lastName, role = 'CLIENT') => {
  // Validate input
  if (!validateEmail(email)) throw new Error('Invalid email format');
  if (!validatePassword(password)) throw new Error('Password must be at least 8 characters with uppercase, lowercase, number, and special character');

  // Check if user exists
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) throw new Error('User already exists');

  // Get role
  const roleObj = await prisma.role.findUnique({ 
    where: { name: role },
    include: { permissions: true }
  });
  if (!roleObj) throw new Error(`Role ${role} not found`);

  // Hash password and create user
  const hashedPassword = await hashPassword(password);
  const user = await prisma.user.create({
    data: {
      email,
      password: hashedPassword,
      firstName,
      lastName,
      roleId: roleObj.id
    },
    include: { role: { include: { permissions: true } } }
  });

  const permissions = user.role.permissions.map(p => p.name);
  const accessToken = generateAccessToken(user.id, user.email, user.role.name, permissions);
  const refreshToken = generateRefreshToken(user.id);

  // Store refresh token
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await prisma.refreshToken.create({
    data: { token: refreshToken, userId: user.id, expiresAt }
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role.name
    },
    accessToken,
    refreshToken
  };
};

export const loginUser = async (email, password) => {
  const user = await prisma.user.findUnique({
    where: { email },
    include: { role: { include: { permissions: true } } }
  });

  if (!user) throw new Error('User not found');
  if (user.isSuspended) throw new Error('User account is suspended');
  if (!user.isActive) throw new Error('User account is inactive');

  const passwordMatch = await comparePasswords(password, user.password);
  if (!passwordMatch) throw new Error('Invalid password');

  const permissions = user.role.permissions.map(p => p.name);
  const accessToken = generateAccessToken(user.id, user.email, user.role.name, permissions);
  const refreshToken = generateRefreshToken(user.id);

  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await prisma.refreshToken.create({
    data: { token: refreshToken, userId: user.id, expiresAt }
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role.name
    },
    accessToken,
    refreshToken,
    permissions
  };
};

export const refreshAccessToken = async (refreshToken) => {
  const decoded = verifyRefreshToken(refreshToken);
  
  const token = await prisma.refreshToken.findUnique({ 
    where: { token: refreshToken },
    include: { user: { include: { role: { include: { permissions: true } } } } }
  });

  if (!token || token.revokedAt) throw new Error('Refresh token is invalid or revoked');
  if (new Date() > token.expiresAt) throw new Error('Refresh token has expired');

  const user = token.user;
  const permissions = user.role.permissions.map(p => p.name);
  const newAccessToken = generateAccessToken(user.id, user.email, user.role.name, permissions);

  return { accessToken: newAccessToken };
};

export const logoutUser = async (refreshToken) => {
  await prisma.refreshToken.update(
    { where: { token: refreshToken } },
    { data: { revokedAt: new Date() } }
  ).catch(() => {}); // Ignore if token doesn't exist
};

export default { registerUser, loginUser, refreshAccessToken, logoutUser };
```

### 5.2 User Service
**File: `backend/src/services/userService.js`**

```javascript
import { prisma } from '../db.js';

export const getAllUsers = async (skip = 0, take = 10, role = null) => {
  const where = role ? { role: { name: role } } : {};
  
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take,
      include: { role: true },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isActive: true,
        isSuspended: true,
        role: true,
        createdAt: true
      }
    }),
    prisma.user.count({ where })
  ]);

  return { users, total, pages: Math.ceil(total / take) };
};

export const getUserById = async (userId) => {
  return await prisma.user.findUnique({
    where: { id: userId },
    include: { role: { include: { permissions: true } }, profile: true }
  });
};

export const updateUser = async (userId, data) => {
  return await prisma.user.update({
    where: { id: userId },
    data,
    include: { role: true }
  });
};

export const deleteUser = async (userId) => {
  return await prisma.user.delete({
    where: { id: userId }
  });
};

export const suspendUser = async (userId) => {
  return await prisma.user.update(
    { where: { id: userId } },
    { data: { isSuspended: true } }
  );
};

export const unsuspendUser = async (userId) => {
  return await prisma.user.update(
    { where: { id: userId } },
    { data: { isSuspended: false } }
  );
};

export default { 
  getAllUsers, 
  getUserById, 
  updateUser, 
  deleteUser, 
  suspendUser, 
  unsuspendUser 
};
```

---

## STEP 6: Routes

### 6.1 Auth Routes
**File: `backend/src/routes/authRoutes.js`**

```javascript
import express from 'express';
import { registerUser, loginUser, refreshAccessToken, logoutUser } from '../services/authService.js';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = express.Router();

// Register
router.post('/register', async (req, res) => {
  try {
    const { email, password, firstName, lastName } = req.body;
    const result = await registerUser(email, password, firstName, lastName, 'CLIENT');
    res.status(201).json(result);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await loginUser(email, password);
    res.cookie('refreshToken', result.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    res.json({ 
      user: result.user, 
      accessToken: result.accessToken,
      permissions: result.permissions
    });
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
});

// Refresh Token
router.post('/refresh', async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken || req.body.refreshToken;
    if (!refreshToken) throw new Error('Refresh token required');
    
    const result = await refreshAccessToken(refreshToken);
    res.json(result);
  } catch (error) {
    res.status(401).json({ error: error.message });
  }
});

// Logout
router.post('/logout', authMiddleware, async (req, res) => {
  try {
    const refreshToken = req.cookies.refreshToken;
    if (refreshToken) {
      await logoutUser(refreshToken);
    }
    res.clearCookie('refreshToken');
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

export default router;
```

### 6.2 Admin Users Routes
**File: `backend/src/routes/adminUserRoutes.js`**

```javascript
import express from 'express';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requireRole } from '../middleware/rbacMiddleware.js';
import * as userService from '../services/userService.js';

const router = express.Router();

router.use(authMiddleware);
router.use(requireRole(['ADMIN']));

// Get all users
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 10, role } = req.query;
    const skip = (page - 1) * limit;
    const result = await userService.getAllUsers(skip, parseInt(limit), role);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get user by ID
router.get('/:id', async (req, res) => {
  try {
    const user = await userService.getUserById(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    res.json(user);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Update user
router.put('/:id', async (req, res) => {
  try {
    const user = await userService.updateUser(req.params.id, req.body);
    res.json(user);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Delete user
router.delete('/:id', async (req, res) => {
  try {
    await userService.deleteUser(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Suspend user
router.patch('/:id/suspend', async (req, res) => {
  try {
    const user = await userService.suspendUser(req.params.id);
    res.json(user);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Unsuspend user
router.patch('/:id/unsuspend', async (req, res) => {
  try {
    const user = await userService.unsuspendUser(req.params.id);
    res.json(user);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
```

---

## STEP 7: Seed Initial Data

**File: `backend/scripts/seedAuthSystem.js`**

```javascript
import { prisma } from '../src/db.js';
import { hashPassword } from '../src/utils/bcrypt.js';

async function main() {
  console.log('🌱 Seeding auth system...');

  // Create roles
  const adminRole = await prisma.role.upsert({
    where: { name: 'ADMIN' },
    update: {},
    create: { name: 'ADMIN', description: 'Full system access' }
  });

  const developerRole = await prisma.role.upsert({
    where: { name: 'DEVELOPER' },
    update: {},
    create: { name: 'DEVELOPER', description: 'Developer access' }
  });

  const clientRole = await prisma.role.upsert({
    where: { name: 'CLIENT' },
    update: {},
    create: { name: 'CLIENT', description: 'Client access' }
  });

  // Create permissions
  const adminPerms = [
    'users:read', 'users:create', 'users:update', 'users:delete',
    'roles:read', 'roles:create', 'roles:update', 'roles:delete',
    'audit:read', 'settings:manage'
  ];

  const devPerms = [
    'users:read', 'api:access', 'logs:read', 'analytics:read'
  ];

  const clientPerms = [
    'profile:read', 'profile:update', 'data:read'
  ];

  for (const perm of adminPerms) {
    await prisma.permission.upsert({
      where: { name: perm },
      update: {},
      create: { name: perm, category: 'admin', description: perm }
    });
  }

  const adminPermObjs = await prisma.permission.findMany({ where: { name: { in: adminPerms } } });
  const devPermObjs = await prisma.permission.findMany({ where: { name: { in: devPerms } } });
  const clientPermObjs = await prisma.permission.findMany({ where: { name: { in: clientPerms } } });

  // Assign permissions to roles
  await prisma.role.update({
    where: { id: adminRole.id },
    data: { permissions: { connect: adminPermObjs.map(p => ({ id: p.id })) } }
  });

  await prisma.role.update({
    where: { id: developerRole.id },
    data: { permissions: { connect: devPermObjs.map(p => ({ id: p.id })) } }
  });

  await prisma.role.update({
    where: { id: clientRole.id },
    data: { permissions: { connect: clientPermObjs.map(p => ({ id: p.id })) } }
  });

  // Create default admin user
  const adminUser = await prisma.user.upsert({
    where: { email: 'admin@company.com' },
    update: {},
    create: {
      email: 'admin@company.com',
      password: await hashPassword('Admin@12345'),
      firstName: 'Admin',
      lastName: 'User',
      roleId: adminRole.id,
      emailVerified: true
    }
  });

  console.log('✅ Seeding complete!');
  console.log('Admin user:', adminUser.email);
  console.log('Password: Admin@12345');
  console.log('Roles created: ADMIN, DEVELOPER, CLIENT');
}

main()
  .catch(e => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
```

Run seed:
```bash
node backend/scripts/seedAuthSystem.js
```

---

## STEP 8: Update Main Server File

**File: `backend/server.js`** (Add these imports and middleware)

```javascript
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRoutes from './src/routes/authRoutes.js';
import adminUserRoutes from './src/routes/adminUserRoutes.js';
import auditMiddleware from './src/middleware/auditMiddleware.js';

const app = express();

// Middleware
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));
app.use(express.json());
app.use(cookieParser());
app.use(auditMiddleware);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin/users', adminUserRoutes);

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});
```

---

## STEP 9: Environment Variables

**File: `.env`**

```
DATABASE_URL="postgresql://user:password@localhost:5432/fraudblock_auth"

# JWT
JWT_SECRET="your-strong-secret-key-min-32-characters-long!!!"
JWT_REFRESH_SECRET="your-strong-refresh-secret-key-min-32-characters!!!"
JWT_EXPIRY="15m"
JWT_REFRESH_EXPIRY="7d"

# Server
NODE_ENV="development"
PORT="3000"
FRONTEND_URL="http://localhost:5173"

# Email (optional)
SMTP_HOST="smtp.gmail.com"
SMTP_PORT="587"
SMTP_USER="your-email@gmail.com"
SMTP_PASS="your-app-password"
```

---

## STEP 10: Testing with Postman

Create requests for:

1. **Register**: POST `/api/auth/register`
2. **Login**: POST `/api/auth/login`
3. **Get All Users**: GET `/api/admin/users` (Admin only)
4. **Create User**: POST `/api/admin/users`
5. **Suspend User**: PATCH `/api/admin/users/:id/suspend`

---

## Frontend Implementation Example

**File: `frontend/src/context/AuthContext.jsx`**

```jsx
import React, { createContext, useState, useEffect } from 'react';
import { apiClient } from '../services/apiClient';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if user is already logged in
    const token = localStorage.getItem('accessToken');
    if (token) {
      // Verify token is still valid
      checkAuth();
    }
    setLoading(false);
  }, []);

  const checkAuth = async () => {
    try {
      const response = await apiClient.get('/api/auth/me');
      setUser(response.data.user);
      setRole(response.data.role);
      setPermissions(response.data.permissions);
    } catch (error) {
      localStorage.removeItem('accessToken');
    }
  };

  const login = async (email, password) => {
    const response = await apiClient.post('/api/auth/login', { email, password });
    const { user, accessToken, permissions } = response.data;
    
    localStorage.setItem('accessToken', accessToken);
    setUser(user);
    setRole(user.role);
    setPermissions(permissions);
    
    return { user, permissions };
  };

  const logout = async () => {
    await apiClient.post('/api/auth/logout');
    localStorage.removeItem('accessToken');
    setUser(null);
    setRole(null);
    setPermissions([]);
  };

  const value = {
    user,
    role,
    permissions,
    loading,
    login,
    logout,
    isAuthenticated: !!user
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthContext;
```

---

## Next Steps

1. ✅ Setup database schema
2. ✅ Create core utilities & middleware
3. ✅ Implement auth services
4. ✅ Create routes
5. ✅ Seed data
6. ✨ **Next**: Create React components for login/admin dashboard
7. ✨ **Next**: Implement email verification
8. ✨ **Next**: Add password reset flow
9. ✨ **Next**: Deploy to production

Start with Step 1 and work through systematically!
