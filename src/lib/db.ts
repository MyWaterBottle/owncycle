import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ["error"], // never query-level logging: health data must not reach the logs
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
