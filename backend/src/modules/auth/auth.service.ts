import crypto from "crypto";
import bcrypt from "bcryptjs";
import ApiError from "../../utils/ApiError";
import {
  clientRegisterInput,
  engineerRegisterInput,
  loginInput,
} from "./auth.validation";
import db from "../../config/db";
import { getPublicClientUrl } from "../../config/clientUrl";
import generateToken from "../../utils/generateToken";
import { revokeAllUserSessions } from "../../utils/tokenRevocation";
import { sendVerificationEmail } from "../../utils/sendVerificationEmail";
import { passwordFingerprint, signPurposeToken, verifyPurposeToken } from "../../utils/purposeToken";
import transporter from "../../config/mailer";
import {
  emailChangeOtpHtml,
  getEmailFrom,
  loginOtpEmailHtml,
  passwordResetEmailHtml,
} from "../../utils/emailTemplate";
import { cacheDel, cacheGet, cacheSet } from "../../config/redis";
import { deleteUploadFiles } from "../../config/upload";
import { generateProfileSlug } from "../../utils/slug";
import { DISPOSABLE_EMAIL_MESSAGE, isDisposableEmail } from "../../utils/disposableEmail";
import {
  MIN_ENGINEER_PORTFOLIO,
  hasCompleteEngineerApplication,
} from "./engineerVerification";

function stripPassword<T extends { password: string }>({ password: _, ...safe }: T) {
  return safe;
}

async function deleteEngineerPortfolioFiles(engineerId: number) {
  const items = await db.portfolioProject.findMany({
    where: { engineerId },
    include: { files: true },
  });

  await deleteUploadFiles(
    items.flatMap((item) => [
      item.coverImageUrl,
      ...item.files.map((file) => file.fileUrl),
    ]),
  );
}

export async function checkRegistrationEmail(email: string) {
  const normalized = email.toLowerCase().trim();
  const user = await db.user.findUnique({
    where: { email: normalized },
    include: {
      profile: { include: { portfolio: { select: { id: true } } } },
    },
  });

  if (!user) {
    return { status: "available" as const };
  }

  if (
    !user.googleId &&
    user.role === "ENGINEER" &&
    user.profile?.verificationStatus === "PENDING" &&
    !hasCompleteEngineerApplication(user.profile)
  ) {
    return {
      status: "resume_engineer" as const,
      portfolioCount: user.profile.portfolio.length,
    };
  }

  // (not whose account it is: anyone may ask this)
  return { status: "exists" as const };
}

export async function registerClient(data: clientRegisterInput) {
  const { name, email, password } = data;
  if (isDisposableEmail(email)) throw new ApiError(400, DISPOSABLE_EMAIL_MESSAGE);

  const existingUser = await db.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new ApiError(400, "Email already in use");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const user = await db.user.create({
    data: {
      name,
      email,
      password: hashedPassword,
      role: "CLIENT",
      isVerified: false,
    },
  });

  try {
    await sendVerificationEmail(user.id, user.email);
  } catch {
    // Account is created; user can request a new link from support or login error flow
  }
  return stripPassword(user);
}

async function notifyEngineerApplicationSubmitted(userId: string) {
  const { createNotification } = await import("../../utils/notifications");
  await createNotification(
    userId,
    "ENGINEER_APPLICATION_RECEIVED",
    "Engineer application received",
    "We are reviewing your documents and portfolio. We will notify you when you are accepted.",
    "/settings",
    { force: true },
  );

  const admins = await db.user.findMany({ where: { role: "ADMIN" }, select: { id: true } });
  for (const admin of admins) {
    await createNotification(
      admin.id,
      "ENGINEER_APPLICATION_RECEIVED",
      "New Engineer Application",
      "A new engineer has submitted their application and is pending review.",
      "/admin/verification",
      { force: true },
    );
  }
}

export async function registerEngineer(
  data: engineerRegisterInput,
  portfolioUrls: string[] = [],
) {
  const { name, email, password, specialty, bio, nationality } = data;
  if (isDisposableEmail(email)) throw new ApiError(400, DISPOSABLE_EMAIL_MESSAGE);

  if (portfolioUrls.length < MIN_ENGINEER_PORTFOLIO) {
    throw new ApiError(400, "Upload at least 3 portfolio work samples");
  }

  const existingUser = await db.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new ApiError(400, "Email already in use");
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const user = await db.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: "ENGINEER",
        isVerified: false,
      },
    });

    const slug = await generateProfileSlug(name, u.id);

    await tx.engineerProfile.create({
      data: {
        userId: u.id,
        specialty,
        bio,
        nationality,
        slug,
        portfolio: {
          create: portfolioUrls.map((coverImageUrl, index) => ({
            coverImageUrl,
            description: `Portfolio work ${index + 1}`,
          })),
        },
      },
    });

    return tx.user.findUnique({ where: { id: u.id }, include: { profile: true } });
  });

  if (!user) throw new ApiError(500, "Failed to create user");

  try {
    await sendVerificationEmail(user.id, user.email);
  } catch {
    // Account is created; verification email can be resent later
  }
  await notifyEngineerApplicationSubmitted(user.id);

  return stripPassword(user);
}

export async function resumeEngineerRegistration(
  data: clientRegisterInput,
  portfolioUrls: string[],
) {
  const { email, password } = data;

  if (portfolioUrls.length < MIN_ENGINEER_PORTFOLIO) {
    throw new ApiError(400, "Upload at least 3 portfolio work samples");
  }

  const user = await db.user.findUnique({
    where: { email },
    include: {
      profile: { include: { portfolio: { select: { id: true } } } },
    },
  });

  if (!user || user.role !== "ENGINEER" || !user.profile) {
    throw new ApiError(404, "No incomplete engineer registration found for this email");
  }
  if (user.googleId) {
    throw new ApiError(
      400,
      "This account uses Google sign-in. Sign in with Google to finish uploading your documents.",
    );
  }
  if (user.profile.verificationStatus !== "PENDING") {
    throw new ApiError(400, "This engineer account is already complete. Sign in instead.");
  }

  if (hasCompleteEngineerApplication(user.profile)) {
    throw new ApiError(400, "This engineer account is already complete. Sign in instead.");
  }

  const validPassword = await bcrypt.compare(password, user.password);
  if (!validPassword) {
    throw new ApiError(400, "Incorrect password for this account");
  }

  const existingCount = user.profile.portfolio.length;
  if (existingCount >= MIN_ENGINEER_PORTFOLIO) {
    throw new ApiError(400, "This engineer account is already complete. Sign in instead.");
  }

  const needed = MIN_ENGINEER_PORTFOLIO - existingCount;
  if (portfolioUrls.length < needed) {
    throw new ApiError(
      400,
      `Upload at least ${needed} more portfolio work sample${needed === 1 ? "" : "s"}`,
    );
  }

  await db.portfolioProject.createMany({
    data: portfolioUrls.slice(0, needed).map((coverImageUrl, index) => ({
      engineerId: user.profile!.id,
      coverImageUrl,
      description: `Portfolio work ${existingCount + index + 1}`,
    })),
  });

  const refreshed = await db.user.findUnique({
    where: { id: user.id },
    include: { profile: { include: { portfolio: { select: { id: true } } } } },
  });
  if (!refreshed) throw new ApiError(404, "User not found");

  if (!refreshed.isVerified) {
    try {
      await sendVerificationEmail(refreshed.id, refreshed.email);
    } catch {
      // Portfolio saved; verification email can be resent later
    }
  }

  if (!hasCompleteEngineerApplication(refreshed.profile ?? {})) {
    throw new ApiError(
      400,
      "Upload at least 3 portfolio work samples before submitting for review",
    );
  }

  await notifyEngineerApplicationSubmitted(user.id);

  return stripPassword(refreshed);
}

export async function applyClientAsEngineer(
  userId: string,
  data: import("./auth.validation").ClientApplyEngineerInput,
  portfolioUrls: string[] = [],
) {
  const { specialty, bio, nationality } = data;

  if (portfolioUrls.length < MIN_ENGINEER_PORTFOLIO) {
    throw new ApiError(400, "Upload at least 3 portfolio work samples");
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    include: { profile: { include: { portfolio: true } } },
  });
  if (!user) throw new ApiError(404, "User not found");
  if (user.role === "ENGINEER") {
    throw new ApiError(400, "You are already an engineer");
  }
  if (user.role === "ADMIN") {
    throw new ApiError(403, "Admins cannot apply as engineers");
  }

  if (
    user.profile?.verificationStatus === "PENDING" &&
    hasCompleteEngineerApplication(user.profile)
  ) {
    throw new ApiError(400, "Your engineer application is already under review");
  }

  const portfolioCreate = portfolioUrls.map((coverImageUrl, index) => ({
    coverImageUrl,
    description: `Portfolio work ${index + 1}`,
  }));

  if (user.profile) {
    await deleteEngineerPortfolioFiles(user.profile.id);
    await db.portfolioProject.deleteMany({ where: { engineerId: user.profile.id } });
    await db.engineerProfile.update({
      where: { id: user.profile.id },
      data: {
        specialty,
        bio,
        nationality,
        verificationStatus: "PENDING",
        portfolio: { create: portfolioCreate },
      },
    });
  } else {
    const slug = await generateProfileSlug(user.name, userId);
    await db.engineerProfile.create({
      data: {
        userId,
        specialty,
        bio,
        nationality,
        slug,
        verificationStatus: "PENDING",
        portfolio: { create: portfolioCreate },
      },
    });
  }

  await notifyEngineerApplicationSubmitted(userId);

  const refreshed = await db.user.findUnique({
    where: { id: userId },
    include: { profile: { include: { portfolio: true } } },
  });

  return stripPassword(refreshed!);
}

export async function completeGoogleEngineerRegistration(
  userId: string,
  data: import("./auth.validation").ClientApplyEngineerInput,
  portfolioUrls: string[] = [],
) {
  const { specialty, bio, nationality } = data;

  if (portfolioUrls.length < MIN_ENGINEER_PORTFOLIO) {
    throw new ApiError(400, "Upload at least 3 portfolio work samples");
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    include: { profile: { include: { portfolio: true } } },
  });
  if (!user) throw new ApiError(404, "User not found");
  if (user.role !== "ENGINEER") {
    throw new ApiError(400, "Only engineer accounts can complete this registration");
  }
  if (!user.googleId) {
    throw new ApiError(400, "This flow is only available for Google sign-up accounts");
  }
  if (!user.profile) {
    throw new ApiError(400, "Engineer profile not found");
  }
  if (user.profile.verificationStatus !== "PENDING") {
    throw new ApiError(400, "Your engineer profile is already complete");
  }

  if (hasCompleteEngineerApplication(user.profile)) {
    throw new ApiError(400, "Your engineer registration is already complete");
  }

  await deleteEngineerPortfolioFiles(user.profile.id);
  await db.portfolioProject.deleteMany({ where: { engineerId: user.profile.id } });
  await db.engineerProfile.update({
    where: { id: user.profile.id },
    data: {
      specialty,
      bio,
      nationality,
      verificationStatus: "PENDING",
      portfolio: {
        create: portfolioUrls.map((coverImageUrl, index) => ({
          coverImageUrl,
          description: `Portfolio work ${index + 1}`,
        })),
      },
    },
  });

  await notifyEngineerApplicationSubmitted(userId);

  const refreshed = await db.user.findUnique({
    where: { id: userId },
    include: { profile: { include: { portfolio: true } } },
  });

  return stripPassword(refreshed!);
}

// Step 1 — validate credentials, send OTP
export async function login(data: loginInput) {
  const { email, password } = data;

  const user = await db.user.findUnique({ where: { email } });
  if (!user) throw new ApiError(400, "Invalid email or password");

  const isPasswordValid = await bcrypt.compare(password, user.password);
  if (!isPasswordValid) throw new ApiError(400, "Invalid email or password");
  if (!user.isVerified) {
    throw new ApiError(403, "Please verify your email before logging in");
  }

  // --- BYPASS OTP FOR SEED ACCOUNTS IN LOCALHOST ---
  const isLocalHost = process.env.NODE_ENV !== "production";
  const isSeedAccount = ["admin@clinka.com", "client@clinka.com", "engineer@clinka.com"].includes(user.email);
  if (isLocalHost && isSeedAccount) {
    const token = generateToken(user.id, user.role);
    const { password: _, ...userWithoutPassword } = user;
    return { token, user: userWithoutPassword };
  }
  // -------------------------------------------------

  // generate 6 digit OTP using cryptographically secure PRNG
  const otp = crypto.randomInt(100000, 1000000).toString();

  await cacheSet(`otp:${user.id}`, otp, 600);
  console.log(`OTP cached for user ${user.id} (10 min TTL)`);

  // send to email
  try {
    const info = await transporter.sendMail({
      from: getEmailFrom(),
      to: email,
      subject: "Your CLINKA login code",
      html: loginOtpEmailHtml(otp),
    });
    console.log("OTP email sent:", info.messageId, info.accepted);
  } catch (error) {
    console.warn(
      "Failed to send OTP email:",
      error instanceof Error ? error.message : "Unknown error",
    );
  }

  return { message: "OTP sent to your email", userId: user.id };
}

// Step 2 — verify OTP, set cookie
export async function verifyOtp(userId: string, otp: string) {
  const attemptsKey = `otp_attempts:${userId}`;
  const storedOtp = await cacheGet(`otp:${userId}`);

  if (!storedOtp) throw new ApiError(400, "OTP expired or not found");

  if (storedOtp !== otp) {
    const rawAttempts = await cacheGet(attemptsKey);
    const attempts = (Number(rawAttempts) || 0) + 1;
    if (attempts >= 5) {
      await cacheDel(`otp:${userId}`);
      await cacheDel(attemptsKey);
      throw new ApiError(400, "Too many failed attempts. Please request a new OTP.");
    }
    await cacheSet(attemptsKey, String(attempts), 600);
    throw new ApiError(400, "Invalid OTP");
  }

  await cacheDel(`otp:${userId}`);
  await cacheDel(attemptsKey);

  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(404, "User not found");

  const token = generateToken(user.id, user.role);
  const { password: _, ...userWithoutPassword } = user;

  return { token, user: userWithoutPassword };
}

export async function verifyEmail(token: string) {
  let payload;
  try {
    payload = verifyPurposeToken(token, "verify-email");
  } catch (error) {
    throw new ApiError(400, "Invalid or expired verification link");
  }

  const existing = await db.user.findUnique({
    where: { id: payload.userId },
  });

  if (!existing) {
    throw new ApiError(400, "Invalid or expired verification link");
  }

  // The link signs in once, when it verifies the address. Opened again it only says the address is verified.
  if (existing.isVerified) return { token: null, user: stripPassword(existing) };

  const user = await db.user.update({
    where: { id: existing.id },
    data: { isVerified: true },
  });

  return { token: generateToken(user.id, user.role), user: stripPassword(user) };
}

export async function forgotPassword(email: string) {
  const user = await db.user.findUnique({ where: { email } });
  // the same answer whether or not the address has an account: this form must not tell who is registered here
  if (!user) return;

  const token = signPurposeToken(
    "password-reset",
    { userId: user.id, pwd: passwordFingerprint(user.password) },
    "15m",
  );

  const resetUrl = `${getPublicClientUrl()}/reset-password?token=${token}`;

  // not waited for: an answer that takes as long as a mail does would tell as much as the words
  void transporter
    .sendMail({
      from: getEmailFrom(),
      to: email,
      subject: "Reset your CLINKA password",
      html: passwordResetEmailHtml(resetUrl),
    })
    .then((info) => console.log("Reset email sent:", info.messageId, info.accepted))
    .catch((error: unknown) => {
      console.warn("Failed to send password reset email:", error instanceof Error ? error.message : "Unknown error");
      if (process.env.NODE_ENV !== "production") console.warn(`Password reset link: ${resetUrl}`);
    });
}

export async function resetPassword(token: string, newPassword: string) {
  let payload;
  try {
    payload = verifyPurposeToken(token, "password-reset");
  } catch (error) {
    throw new ApiError(400, "Invalid or expired password reset link");
  }

  const user = await db.user.findUnique({ where: { id: payload.userId } });
  if (!user || payload.pwd !== passwordFingerprint(user.password)) {
    throw new ApiError(400, "Invalid or expired password reset link");
  }

  const hashed = await bcrypt.hash(newPassword, 10);

  // only while the password is still the one the link was made for: the same link sent twice at once works once
  const changed = await db.user.updateMany({
    where: { id: user.id, password: user.password },
    data: { password: hashed },
  });
  if (changed.count === 0) throw new ApiError(400, "Invalid or expired password reset link");
  await revokeAllUserSessions(payload.userId);
}

/**
 * To the address of the account itself, for someone who cannot sign in yet. The answer is the same whatever the address
 * is, so that it tells nobody who has an account.
 */
export async function resendVerificationEmail(email: string) {
  const user = await db.user.findUnique({ where: { email } });
  if (user && !user.isVerified) await sendVerificationEmail(user.id, user.email);
}

export async function requestEmailChange(userId: string, newEmail: string) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(404, "User not found");
  if (user.email === newEmail) {
    throw new ApiError(400, "New email is the same as your current email");
  }
  if (isDisposableEmail(newEmail)) throw new ApiError(400, DISPOSABLE_EMAIL_MESSAGE);

  const taken = await db.user.findUnique({ where: { email: newEmail } });
  if (taken) throw new ApiError(400, "Email already in use");

  const otp = crypto.randomInt(100000, 1000000).toString();

  await cacheSet(
    `email-change:${userId}`,
    JSON.stringify({ newEmail, otp }),
    600,
  );

  try {
    await transporter.sendMail({
      from: getEmailFrom(),
      to: newEmail,
      subject: "Confirm your new CLINKA email",
      html: emailChangeOtpHtml(otp),
    });
  } catch (error) {
    console.warn("Failed to send email-change OTP:", error);
    if (process.env.NODE_ENV !== "production") console.warn(`OTP for ${newEmail}: ${otp}`);
  }

  return { message: "Verification code sent to your new email address" };
}

export async function confirmEmailChange(userId: string, otp: string) {
  const attemptsKey = `email_change_attempts:${userId}`;
  const raw = await cacheGet(`email-change:${userId}`);
  if (!raw) throw new ApiError(400, "OTP expired or not found");

  const { newEmail, otp: storedOtp } = JSON.parse(raw) as {
    newEmail: string;
    otp: string;
  };

  if (storedOtp !== otp) {
    const rawAttempts = await cacheGet(attemptsKey);
    const attempts = (Number(rawAttempts) || 0) + 1;
    if (attempts >= 5) {
      await cacheDel(`email-change:${userId}`);
      await cacheDel(attemptsKey);
      throw new ApiError(400, "Too many failed attempts. Please request a new verification code.");
    }
    await cacheSet(attemptsKey, String(attempts), 600);
    throw new ApiError(400, "Invalid OTP");
  }

  await cacheDel(`email-change:${userId}`);
  await cacheDel(attemptsKey);

  const updated = await db.user.update({
    where: { id: userId },
    data: { email: newEmail },
  });
  const { password: _, ...safe } = updated;
  return safe;
}

export async function changePassword(
  userId: string,
  oldPassword: string,
  newPassword: string,
) {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(404, "User not found");

  const isMatch = await bcrypt.compare(oldPassword, user.password);
  if (!isMatch) throw new ApiError(401, "Old password is incorrect");

  const hashed = await bcrypt.hash(newPassword, 10);
  await db.user.update({
    where: { id: userId },
    data: { password: hashed },
  });
  await revokeAllUserSessions(userId);
}
