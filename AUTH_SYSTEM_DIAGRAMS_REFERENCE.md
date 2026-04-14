# Production Authentication System - Architecture & Diagrams

## COMPLETE AUTHENTICATION FLOW

```
┌─────────────┐
│   CLIENT    │
│  (Browser)  │
└──────┬──────┘
       │
       │ 1. Register/Login with credentials
       │
       ▼
┌──────────────────────────────────────────┐
│      BACKEND - Express Server            │
├──────────────────────────────────────────┤
│                                          │
│  Route: POST /api/auth/login             │
│  ├─ Validate credentials                 │
│  ├─ Hash password check                  │
│  ├─ Fetch user + role + permissions      │
│  ├─ Generate Access Token (15min)        │
│  ├─ Generate Refresh Token (7days)       │
│  └─ Store Refresh Token in DB            │
│                                          │
└──────────────────────────┬───────────────┘
                           │
         ┌─────────────────┴─────────────────┐
         │                                   │
    HTTP Response                      Set HttpOnly Cookie
  ├─ Access Token                    (Refresh Token)
  ├─ User Info
  └─ Permissions
         │
         ▼
┌──────────────────────────────────────────┐
│   FRONTEND - React                       │
├──────────────────────────────────────────┤
│                                          │
│  1. Save Access Token in Memory          │
│  2. Store Refresh Token in Cookie (auto) │
│  3. Update AuthContext                   │
│  4. Redirect to dashboard                │
│                                          │
└──────────────────────────────────────────┘
         │
         │ 2. Make API Request with token
         │
         ▼
┌──────────────────────────────────────────┐
│  Authorization Header                    │
│  "Bearer <ACCESS_TOKEN>"                 │
└──────────────────────────┬───────────────┘
                           │
                           ▼
                   ┌───────────────────┐
                   │   Auth Middleware │
                   ├───────────────────┤
                   │ Verify JWT Token  │
                   │ Extract user info │
                   │ Attach to request │
                   └────────┬──────────┘
                            │
         ┌──────────────────┴──────────────┐
         │                                 │
    Valid Token                    Expired Token
         │                                 │
         ▼                                 ▼
   ┌──────────┐          ┌─────────────────────┐
   │ Continue │          │ Try Refresh Token   │
   │ to route │          │ POST /api/auth/....  │
   └──────────┘          │  (Auto-retry)       │
                         ├─────────────────────┤
                         │ ✓ New Access Token  │
                         │   (retry request)   │
                         │                     │
                         │ ✗ RefreshToken bad  │
                         │   (logout user)     │
                         └─────────────────────┘
```

---

## ROLE-BASED ACCESS CONTROL (RBAC) FLOW

```
User Request
    │
    ▼
┌─────────────────────────────────────────┐
│  Extract User from Auth Middleware      │
│  User contains: id, email, role, perms  │
└─────────────────────┬───────────────────┘
                      │
                      ▼
            ┌──────────────────────┐
            │ Check Required Role  │
            │ (for this endpoint)  │
            └──────────┬───────────┘
                       │
         ┌─────────────┴─────────────┐
         │                           │
    Role Match?              Role Mismatch?
         │                           │
      YES│                        NO│
         │                           │
         ▼                           ▼
    ┌─────────┐            ┌──────────────┐
    │Check    │            │Return 403    │
    │Perms    │            │Forbidden     │
    └────┬────┘            └──────────────┘
         │
         ▼
   ┌ ─────────────────────┐
   │ Has Permission?      │
   │ (if specified)       │
   └─────────┬────────────┘
             │
    ┌────────┴────────┐
    │                 │
   YES               NO
    │                 │
    ▼                 ▼
┌─────────┐      ┌──────────────┐
│Execute  │      │Return 403    │
│Handler  │      │Insufficient  │
└─────────┘      │Permissions   │
                 └──────────────┘
```

---

## DATABASE RELATIONSHIPS

```
┌──────────────────────────────────────────────────────────────┐
│                         USER                                 │
├──────────────────────────────────────────────────────────────┤
│  id (PK)                                                     │
│  email (UNIQUE)                                              │
│  password (HASHED)                                           │
│  firstName, lastName                                         │
│  isActive, isSuspended, emailVerified                        │
│  roleId (FK) ────────────────────────────┐                   │
│  createdAt, updatedAt                     │                  │
└──────────────────────────────────────────┼──────────────────┘
                                           │
                                    ┌──────┴─────────┐
                                    │ Many-to-One    │
                                    ▼                │
      ┌──────────────────────────────────────────┐ │
      │              ROLE                        │ │
      ├──────────────────────────────────────────┤ │
      │  id (PK) ◄─────────────────────────────┘ │
      │  name (UNIQUE)                           │
      │  description                             │
      │  permissions[] (Many-to-Many)            │
      └───────┬──────────────────────────────────┘
              │
              │ Many-to-Many through RolePermission
              │
              ▼
      ┌──────────────────────────────────────────┐
      │            PERMISSION                    │
      ├──────────────────────────────────────────┤
      │  id (PK)                                 │
      │  name (UNIQUE)                           │
      │  description                             │
      │  category                                │
      └──────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────────┐
│ USER (has many)                                              │
├──────────────────────────────────────────────────────────────┤
│                         ▼                                    │
│             REFRESHTOKEN / SESSION                          │
│  ┌─────────────────────────────────────┐                     │
│  │  id, token (UNIQUE), userId (FK)    │                     │
│  │  expiresAt, revokedAt               │                     │
│  └─────────────────────────────────────┘                     │
│                         ▼                                    │
│                   AUDITLOG                                   │
│  ┌──────────────────────────────────────┐                    │
│  │  id, action, resource, resourceId    │                    │
│  │  userId (FK), ipAddress, userAgent   │                    │
│  │  status, changes (JSON), createdAt   │                    │
│  └──────────────────────────────────────┘                    │
│                         ▼                                    │
│                    APIKEY                                    │
│  ┌──────────────────────────────────────┐                    │
│  │  id, name, key, hashedKey (UNIQUE)   │                    │
│  │  isActive, lastUsedAt, expiresAt     │                    │
│  └──────────────────────────────────────┘                    │
└──────────────────────────────────────────────────────────────┘
```

---

## PERMISSION HIERARCHY

```
                    ┌─────────────────────────────────────┐
                    │         ADMIN                       │
                    │  Users: Create, Read, Update, Delete│
                    │  Roles: Full management             │
                    │  Audit: View all logs               │
                    │  Settings: Manage system            │
                    └─────────────────────────────────────┘
                                   │
                ┌──────────────────┴──────────────────┐
                │                                     │
                ▼                                     ▼
    ┌──────────────────────────┐      ┌──────────────────────────┐
    │      DEVELOPER           │      │       CLIENT             │
    ├──────────────────────────┤      ├──────────────────────────┤
    │ Users: Read only         │      │ Profile: Own only        │
    │ API: Full access         │      │ Data: Own only           │
    │ Logs: Filtered (own)     │      │ History: Own only        │
    │ Analytics: Performance   │      │ Settings: Own only       │
    │ Webhooks: Create own     │      │ Billing: Own only        │
    │ Integrations: Manage own │      │ Reports: Generate own    │
    └──────────────────────────┘      └──────────────────────────┘

PERMISSION CATEGORIES:
├─ users: users:read, users:create, users:update, users:delete, users:suspend
├─ roles: roles:read, roles:create, roles:update, roles:delete
├─ permissions: permissions:read, permissions:create, permissions:delete
├─ api: api:create_key, api:revoke_key, api:list_keys
├─ audit: audit:read, audit:export
├─ settings: settings:manage, settings:update
└─ analytics: analytics:read, analytics:export
```

---

## STATE MANAGEMENT FLOW (Frontend)

```
┌─────────────────────────────────────────────────────────────┐
│                   AuthContext                               │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│  State:                                                    │
│  ├─ user { id, email, firstName, lastName }              │
│  ├─ role "ADMIN" | "DEVELOPER" | "CLIENT"                │
│  ├─ permissions ["users:read", "users:create", ...]     │
│  ├─ accessToken (in memory)                              │
│  ├─ isAuthenticated (boolean)                            │
│  └─ loading (boolean)                                    │
│                                                             │
│  Methods:                                                  │
│  ├─ login(email, password) → updates state              │
│  ├─ logout() → clears state                             │
│  ├─ checkAuth() → verify token                          │
│  └─ hasPermission(permission) → true/false              │
│                                                             │
└─────────────────────────────────────────────────────────────┘
                            │
                ┌───────────┴───────────┐
                │                       │
                ▼                       ▼
        ┌──────────────────┐   ┌──────────────────┐
        │ useAuth Hook     │   │ Components       │
        │ ├─ useAuth()     │   │ ├─ Navbar        │
        │ ├─ useRole()     │   │ ├─ ProtectedRoute│
        │ └─ usePermission │   │ ├─ RoleGuard     │
        │    ()            │   │ └─ PermButton    │
        └──────────────────┘   └──────────────────┘
```

---

## DECISION TREE FOR ENDPOINT PROTECTION

```
        Should this endpoint be protected?
                    │
        ┌───────────┴───────────┐
        │                       │
       NO                      YES
        │                       │
        │                       ▼
        │              Apply @authMiddleware
        │                       │
        │          Does this need role check?
        │             ┌─────────┴──────────┐
        │             │                    │
        │            NO                   YES
        │             │                    │
        │             │          ┌────────┴────────┐
        │             │          │                 │
        │             │      Single        Multiple
        │             │       Role?         Roles?
        │             │      │ │           │  │
        │             │      │ └──────┐    └──┼───┐
        │             │      │        │       │   │
        │             ▼      ▼        ▼       ▼   ▼
        │        Public    @requireRole   @requireRole
        │      Endpoint   (['ADMIN'])    (['ADMIN','DEV'])
        │         │            │              │
        │         │            └──────┬───────┘
        │         │                   │
        │         │      Check specific permission?
        │         │             │
        │         │    ┌────────┴────────┐
        │         │    │                 │
        │         │   YES               NO
        │         │    │                 │
        │         │    ▼                 │
        │         │  @requirePermission  │
        │         │  (['users:create'])  │
        │         │    │                 │
        │         └────┼─────────────────┘
        │              │
        ▼              ▼
    Return Response
     (Success/Error)


EXAMPLE ENDPOINT PROTECTION:

// Public endpoint
app.get('/api/health', (req, res) => res.json({ ok: true }));

// Protected (any auth user)
app.post(
  '/api/user/profile',
  authMiddleware,
  (req, res) => { ... }
);

// Admin only
app.get(
  '/api/users',
  authMiddleware,
  requireRole(['ADMIN']),
  (req, res) => { ... }
);

// Admin or Developer, with specific permission
app.post(
  '/api/api-keys',
  authMiddleware,
  requireRole(['ADMIN', 'DEVELOPER']),
  requirePermission(['api:create_key']),
  (req, res) => { ... }
);
```

---

## PASSWORD RESET FLOW

```
User Input Email
       │
       ▼
Email exists in DB?
       │
    ┌──┴──┐
   Yes    No
    │      │
    │      └─→ Return "Email sent" (don't reveal)
    │
    ▼
Generate Reset Token
├─ Short-lived (15-30 minutes)
├─ Store hashed in DB
└─ Send via email link
       │
       ▼
User clicks email link
       │
       ▼
Frontend: GET /api/auth/verify-reset-token
    ├─ Token valid?
    │   ├─Yes → Show password form
    │   └─No → Show error
    │
    └─→ User enters new password
            │
            ▼
        POST /api/auth/reset-password
        ├─ Verify token
        ├─ Hash new password
        ├─ Update user
        ├─ Invalidate token
        └─ Redirect to login
```

---

## AUDIT LOG CAPTURE STRATEGY

```
Sensitive Operations to Log:

User Management:
├─ User created (by admin)
├─ User deleted (by admin)
├─ User suspended/unsuspended
├─ User role changed
├─ User password changed
└─ User email changed

Authentication:
├─ Login attempt (success/failure + reason)
├─ Logout
├─ Token refresh
└─ 2FA enabled/disabled

Role & Permissions:
├─ Role created
├─ Role deleted
├─ Permission added to role
├─ Permission removed from role
└─ User role reassigned

API Keys:
├─ API key generated
├─ API key revoked
├─ API key used
└─ API key rotated

Audit Log Fields for Each:
{
  id: string (UUID)
  userId: string (FK)
  action: string (CREATED_USER, DELETED_USER, etc)
  resource: string (USER, ROLE, API_KEY, etc)
  resourceId: string (ID of affected resource)
  status: "SUCCESS" | "FAILURE"
  reason: string (failure reason)
  changes: {
    before: { ... }
    after: { ... }
  }
  ipAddress: string
  userAgent: string
  createdAt: datetime
}
```

---

## DEPLOYMENT CHECKLIST

```
Pre-Production:
[ ] Database migrations complete
[ ] Seed data created (admin user, roles, permissions)
[ ] JWT secrets generated (32+ chars, cryptographically random)
[ ] HTTPS certificate installed
[ ] Rate limiting configured
[ ] CORS properly set
[ ] Error handling comprehensive
[ ] Logging configured
[ ] Database backups enabled
[ ] All tests passing
[ ] Code reviewed and tested
[ ] Staging environment matches production

Post-Deployment:
[ ] Monitor error logs for 24 hours
[ ] Verify all endpoints working
[ ] Test login with all roles
[ ] Test permission restrictions
[ ] Monitor audit logs
[ ] Check performance metrics
[ ] Verify token expiration/refresh
[ ] Test logout flow
[ ] Verify email notifications (if any)
[ ] Set up alerting for failures
[ ] Document any issues
[ ] Plan rollback procedure
```

---

## COMMON ERRORS & FIXES

```
Error: "TokenExpiredError"
└─ Fix: Frontend should catch 401, call refresh endpoint, retry

Error: "Invalid signature"
└─ Fix: Check JWT_SECRET matches between requests

Error: "CORS error"
└─ Fix: Verify Frontend URL in CORS config

Error: "User not found"
└─ Fix: Check email exists in database

Error: "Permission denied"
└─ Fix: Check user role and required permissions

Error: "Refresh token not found"
└─ Fix: Verify refresh token stored correctly, not expired/revoked

Error: "Password validation failed"
└─ Fix: Check password meets complexity: 8+ chars, uppercase, lowercase, number, special

Error: "Duplicate key value"
└─ Fix: Email already exists or constraint violation - check database
```

---

## QUICK REFERENCE TABLES

### Role Permissions Matrix

| Permission | Admin | Developer | Client |
|---|---|---|---|
| users:read | ✓ | ✓ (filtered) | ✗ |
| users:create | ✓ | ✗ | ✗ |
| users:update | ✓ | ✗ | ✓ (self) |
| users:delete | ✓ | ✗ | ✗ |
| users:suspend | ✓ | ✗ | ✗ |
| roles:read | ✓ | ✗ | ✗ |
| roles:create | ✓ | ✗ | ✗ |
| roles:update | ✓ | ✗ | ✗ |
| roles:delete | ✓ | ✗ | ✗ |
| api:read | ✓ | ✓ | ✓ (own) |
| api:create_key | ✓ | ✓ | ✓ (own) |
| api:revoke_key | ✓ | ✓ | ✓ (own) |
| audit:read | ✓ | ✗ | ✗ |
| settings:manage | ✓ | ✗ | ✗ |
| profile:update | ✓ | ✓ | ✓ (self) |
| analytics:read | ✓ | ✓ | ✗ |

### HTTP Status Codes Reference

| Code | Meaning | When to Use |
|---|---|---|
| 200 | OK | Request successful |
| 201 | Created | Resource created (POST) |
| 400 | Bad Request | Invalid input data |
| 401 | Unauthorized | Missing/invalid token |
| 403 | Forbidden | Valid token but no permission |
| 404 | Not Found | Resource doesn't exist |
| 409 | Conflict | Duplicate email/unique constraint |
| 429 | Too Many Requests | Rate limit exceeded |
| 500 | Server Error | Internal server error |

### Token Expiry Times Reference

| Token Type | Expiry | Storage | Use Case |
|---|---|---|---|
| Access Token | 15 minutes | Memory | API requests |
| Refresh Token | 7 days | HttpOnly Cookie | Generate new access token |
| Email Verification | 24 hours | DB | Email verification link |
| Password Reset | 30 minutes | DB | Password reset link |
| API Key | Never (or custom) | DB | Long-lived API access |

---

## File Organization Best Practices

```
backend/
├── src/
│   ├── middleware/           # Authentication & Authorization
│   │   ├── authMiddleware.js
│   │   ├── rbacMiddleware.js
│   │   ├── auditMiddleware.js
│   │   └── errorHandler.js
│   ├── routes/               # API endpoints organized by resource
│   │   ├── authRoutes.js
│   │   ├── userRoutes.js
│   │   ├── roleRoutes.js
│   │   └── apiKeyRoutes.js
│   ├── services/             # Business logic
│   │   ├── authService.js
│   │   ├── userService.js
│   │   ├── roleService.js
│   │   └── permissionService.js
│   ├── utils/                # Helper functions
│   │   ├── jwt.js
│   │   ├── bcrypt.js
│   │   ├── validators.js
│   │   └── logger.js
│   ├── guards/ or controllers/ # Route handlers
│   │   └── authGuard.js
│   └── app.js                # Express app setup
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── scripts/
│   └── seedAuthSystem.js
├── tests/                    # Unit & integration tests
│   ├── auth.test.js
│   ├── roles.test.js
│   └── middleware.test.js
├── .env                      # Environment variables
├── .env.example              # Template for .env
├── .gitignore                # Exclude .env, node_modules
└── package.json
```

---

## Security Checklist

```
Authentication:
[ ] Passwords hashed with bcrypt (10+ rounds)
[ ] JWT secrets at least 32 characters
[ ] Tokens expire appropriately
[ ] Refresh tokens rotate on use
[ ] Sessions invalidate on logout

Transport Security:
[ ] HTTPS enforced in production
[ ] Security headers set (HSTS, X-Frame-Options, etc)
[ ] CORS properly configured
[ ] Access tokens NOT in cookies (only refresh in HttpOnly)

Data Protection:
[ ] Sensitive data not in logs
[ ] User passwords never saved as plaintext
[ ] API keys hashed before storage
[ ] Database encrypted at rest

Access Control:
[ ] All endpoints require authentication (except public ones)
[ ] Role-based checks enforced
[ ] Permission granularity sufficient
[ ] Audit logging on sensitive operations

Infrastructure:
[ ] .env file never committed
[ ] Secrets rotated regularly
[ ] Database backups encrypted
[ ] Rate limiting enabled
[ ] Error messages don't leak sensitive info
```

This covers the complete architecture and flows for your production authentication system!
