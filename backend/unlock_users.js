import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();

async function unlock() {
  await prisma.user.updateMany({
    data: {
      failedLoginAttempts: 0,
      lockoutUntil: null,
    }
  });
  console.log("All users unlocked successfully.");
}

unlock()
  .catch(e => console.error(e))
  .finally(() => prisma.$disconnect());
