-- CreateTable
CREATE TABLE "InstallSettings" (
    "id" TEXT NOT NULL DEFAULT 'install',
    "instanceName" TEXT NOT NULL DEFAULT 'FlowTest',
    "licenseKey" TEXT,
    "smtpConfig" TEXT,
    "setupCompletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstallSettings_pkey" PRIMARY KEY ("id")
);
