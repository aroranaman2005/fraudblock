-- CreateTable
CREATE TABLE `Transaction` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `customer_id` INTEGER NOT NULL,
    `amount` DOUBLE NOT NULL,
    `old_balance` DOUBLE NOT NULL,
    `new_balance` DOUBLE NOT NULL,
    `location` VARCHAR(191) NOT NULL,
    `tr_type` VARCHAR(191) NOT NULL,
    `fraud` BOOLEAN NOT NULL,
    `probability` DOUBLE NOT NULL,
    `risk_level` VARCHAR(191) NULL DEFAULT 'unknown',
    `recommended_action` VARCHAR(191) NULL DEFAULT 'review',
    `explanation` VARCHAR(191) NULL,
    `model_version` VARCHAR(191) NULL DEFAULT '1.0.0',
    `analyst_reviewed` BOOLEAN NULL DEFAULT false,
    `analyst_label` BOOLEAN NULL,
    `analyst_id` VARCHAR(191) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `timestamp` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `Transaction_fraud_idx`(`fraud`),
    INDEX `Transaction_risk_level_idx`(`risk_level`),
    INDEX `Transaction_analyst_reviewed_idx`(`analyst_reviewed`),
    INDEX `Transaction_timestamp_idx`(`timestamp`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
