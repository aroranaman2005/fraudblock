// Seed script to initialize database with default roles and permissions
// Run with: node scripts/seed.js

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/utils/auth.js';

// Load environment variables
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seed...');

  try {
    // =========================================================================
    // CREATE PERMISSIONS
    // =========================================================================
    console.log('📋 Creating permissions...');

    const permissions = [];
    
    // User permissions
    const p1 = await prisma.permission.upsert({
      where: { name: 'user_read' },
      update: {},
      create: {
        name: 'user_read',
        description: 'Read user information',
        resource: 'users',
        action: 'read'
      }
    });
    permissions.push(p1);

    const p2 = await prisma.permission.upsert({
      where: { name: 'user_write' },
      update: {},
      create: {
        name: 'user_write',
        description: 'Create and update users',
        resource: 'users',
        action: 'write'
      }
    });
    permissions.push(p2);

    const p3 = await prisma.permission.upsert({
      where: { name: 'user_delete' },
      update: {},
      create: {
        name: 'user_delete',
        description: 'Delete users',
        resource: 'users',
        action: 'delete'
      }
    });
    permissions.push(p3);

    // Transaction permissions
    const p4 = await prisma.permission.upsert({
      where: { name: 'transaction_read' },
      update: {},
      create: {
        name: 'transaction_read',
        description: 'Read transaction data',
        resource: 'transactions',
        action: 'read'
      }
    });
    permissions.push(p4);

    const p5 = await prisma.permission.upsert({
      where: { name: 'transaction_write' },
      update: {},
      create: {
        name: 'transaction_write',
        description: 'Update transaction data',
        resource: 'transactions',
        action: 'write'
      }
    });
    permissions.push(p5);

    const p6 = await prisma.permission.upsert({
      where: { name: 'transaction_export' },
      update: {},
      create: {
        name: 'transaction_export',
        description: 'Export transaction data',
        resource: 'transactions',
        action: 'export'
      }
    });
    permissions.push(p6);

    // Log permissions
    const p7 = await prisma.permission.upsert({
      where: { name: 'logs_read' },
      update: {},
      create: {
        name: 'logs_read',
        description: 'Read audit logs',
        resource: 'logs',
        action: 'read'
      }
    });
    permissions.push(p7);

    const p8 = await prisma.permission.upsert({
      where: { name: 'logs_export' },
      update: {},
      create: {
        name: 'logs_export',
        description: 'Export audit logs',
        resource: 'logs',
        action: 'export'
      }
    });
    permissions.push(p8);

    const p9 = await prisma.permission.upsert({
      where: { name: 'logs_delete' },
      update: {},
      create: {
        name: 'logs_delete',
        description: 'Delete audit logs',
        resource: 'logs',
        action: 'delete'
      }
    });
    permissions.push(p9);

    // Role permissions
    const p10 = await prisma.permission.upsert({
      where: { name: 'role_read' },
      update: {},
      create: {
        name: 'role_read',
        description: 'Read roles and permissions',
        resource: 'roles',
        action: 'read'
      }
    });
    permissions.push(p10);

    const p11 = await prisma.permission.upsert({
      where: { name: 'role_write' },
      update: {},
      create: {
        name: 'role_write',
        description: 'Create and update roles',
        resource: 'roles',
        action: 'write'
      }
    });
    permissions.push(p11);

    const p12 = await prisma.permission.upsert({
      where: { name: 'role_delete' },
      update: {},
      create: {
        name: 'role_delete',
        description: 'Delete roles',
        resource: 'roles',
        action: 'delete'
      }
    });
    permissions.push(p12);

    console.log('✅ Created permissions:', permissions.length);

    // =========================================================================
    // CREATE ROLES
    // =========================================================================
    console.log('🔐 Creating roles...');

    // Admin role - full access
    const adminRole = await prisma.role.upsert({
      where: { name: 'admin' },
      update: {},
      create: {
        name: 'admin',
        description: 'Administrator with full system access',
        permissions: {
          create: permissions.map(p => ({
            permissionId: p.id
          }))
        }
      },
      include: { permissions: true }
    });

    // Developer role - manage data and view logs
    const developerRole = await prisma.role.upsert({
      where: { name: 'developer' },
      update: {},
      create: {
        name: 'developer',
        description: 'Developer role for data management and analysis',
        permissions: {
          create: [
            { permissionId: p4.id },  // transaction_read
            { permissionId: p5.id },  // transaction_write
            { permissionId: p6.id },  // transaction_export
            { permissionId: p7.id },  // logs_read
            { permissionId: p8.id },  // logs_export
            { permissionId: p1.id }   // user_read
          ]
        }
      },
      include: { permissions: true }
    });

    // Client role - read-only access
    const clientRole = await prisma.role.upsert({
      where: { name: 'client' },
      update: {},
      create: {
        name: 'client',
        description: 'Client role with read-only access',
        permissions: {
          create: [
            { permissionId: p4.id },  // transaction_read
            { permissionId: p1.id }   // user_read
          ]
        }
      },
      include: { permissions: true }
    });

    console.log('✅ Created roles: Admin, Developer, Client');

    // =========================================================================
    // CREATE DEFAULT ADMIN USER
    // =========================================================================
    console.log('👤 Creating default admin user...');

    const adminPassword = await hashPassword('Admin@1234');

    const adminUser = await prisma.user.upsert({
      where: { email: 'admin@fraudblock.io' },
      update: {},
      create: {
        email: 'admin@fraudblock.io',
        username: 'admin',
        passwordHash: adminPassword,
        firstName: 'System',
        lastName: 'Administrator',
        roleId: adminRole.id,
        isActive: true,
        isEmailVerified: true
      }
    });

    console.log('✅ Created admin user:');
    console.log('   Email: admin@fraudblock.io');
    console.log('   Password: Admin@1234');
    console.log('   ⚠️  Change this password in production!');

    // =========================================================================
    // CREATE SAMPLE DEVELOPER USER
    // =========================================================================
    console.log('👤 Creating sample developer user...');

    const devPassword = await hashPassword('Developer@1234');

    const devUser = await prisma.user.upsert({
      where: { email: 'developer@fraudblock.io' },
      update: {},
      create: {
        email: 'developer@fraudblock.io',
        username: 'developer',
        passwordHash: devPassword,
        firstName: 'John',
        lastName: 'Developer',
        roleId: developerRole.id,
        isActive: true,
        isEmailVerified: true
      }
    });

    console.log('✅ Created developer user:');
    console.log('   Email: developer@fraudblock.io');
    console.log('   Password: Developer@1234');

    // =========================================================================
    // CREATE SAMPLE CLIENT USER
    // =========================================================================
    console.log('👤 Creating sample client user...');

    const clientPassword = await hashPassword('Client@1234');

    const clientUser = await prisma.user.upsert({
      where: { email: 'client@fraudblock.io' },
      update: {},
      create: {
        email: 'client@fraudblock.io',
        username: 'client',
        passwordHash: clientPassword,
        firstName: 'Jane',
        lastName: 'Client',
        roleId: clientRole.id,
        isActive: true,
        isEmailVerified: true
      }
    });

    console.log('✅ Created client user:');
    console.log('   Email: client@fraudblock.io');
    console.log('   Password: Client@1234');

    // =========================================================================
    // SUMMARY
    // =========================================================================
    console.log('\n========================================');
    console.log('🎉 Database seeding completed!');
    console.log('========================================');
    console.log('\n📊 Created:');
    console.log(`   • ${permissions.length} permissions`);
    console.log(`   • 3 roles (Admin, Developer, Client)`);
    console.log(`   • 3 users (admin, developer, client)`);
    console.log('\n🔑 Default Credentials:');
    console.log('   Admin:     admin@fraudblock.io / Admin@1234');
    console.log('   Developer: developer@fraudblock.io / Developer@1234');
    console.log('   Client:    client@fraudblock.io / Client@1234');
    console.log('\n⚠️  IMPORTANT: Change all default passwords in production!');

  } catch (error) {
    console.error('❌ Seeding failed:', error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
