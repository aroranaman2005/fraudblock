-- CreateTable
CREATE TABLE `RegistrationRequest` (
    `id` VARCHAR(191) NOT NULL,
    `email` VARCHAR(255) NOT NULL,
    `firstName` VARCHAR(100) NOT NULL,
    `lastName` VARCHAR(100) NOT NULL,
    `requestedRole` INTEGER NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `reviewedAt` DATETIME(3) NULL,
    `reviewedBy` VARCHAR(191) NULL,
    `reviewReason` TEXT NULL,
    `reviewNotes` TEXT NULL,
    `temporaryPassword` VARCHAR(255) NULL,
    `createdUserId` VARCHAR(191) NULL,
    `requestedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `RegistrationRequest_email_key`(`email`),
    INDEX `RegistrationRequest_email_idx`(`email`),
    INDEX `RegistrationRequest_status_idx`(`status`),
    INDEX `RegistrationRequest_requestedRole_idx`(`requestedRole`),
    INDEX `RegistrationRequest_requestedAt_idx`(`requestedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `RegistrationRequest` ADD CONSTRAINT `RegistrationRequest_requestedRole_fkey` FOREIGN KEY (`requestedRole`) REFERENCES `Role`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
