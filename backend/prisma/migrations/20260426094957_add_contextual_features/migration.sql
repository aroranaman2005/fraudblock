-- AlterTable
ALTER TABLE `transaction` ADD COLUMN `channel` VARCHAR(191) NULL DEFAULT 'web',
    ADD COLUMN `country_risk` DOUBLE NULL DEFAULT 0.0,
    ADD COLUMN `is_first_recipient` INTEGER NULL DEFAULT 0,
    ADD COLUMN `is_new_device` INTEGER NULL DEFAULT 0,
    ADD COLUMN `login_age_hours` DOUBLE NULL DEFAULT 0.0,
    ADD COLUMN `num_failed_logins` INTEGER NULL DEFAULT 0;
