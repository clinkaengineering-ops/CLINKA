/** An engineer's own pictures, and only those, go when they are replaced; and the mail that lets a new user in (audit of January 2027). */
import db from "../../config/db";
import { deleteUploadFile } from "../../config/upload";
import { sendVerificationEmail } from "../../utils/sendVerificationEmail";
import { resendVerificationEmail } from "../auth/auth.service";
import { updateCoverImage } from "./user.service";
import { updateProfileSchema } from "./user.validation";

jest.mock("../../config/upload", () => ({ ...jest.requireActual("../../config/upload"), deleteUploadFile: jest.fn(), deleteUploadFiles: jest.fn() }));
jest.mock("../../utils/sendVerificationEmail", () => ({ sendVerificationEmail: jest.fn() }));

const m = db as unknown as Record<string, Record<string, jest.Mock>>;
const VICTIM = "https://res.cloudinary.com/clinka/image/upload/v1/avatars/victim_avatar_123.png";
const OWN = "https://res.cloudinary.com/clinka/image/upload/v1/covers/my_old_cover_456.png";

describe("replacing the cover", () => {
  const replace = async (was: string, usedByAnAccount: boolean) => {
    jest.clearAllMocks();
    m.engineerProfile.findUnique.mockResolvedValue({ userId: "me", coverImageUrl: was });
    m.engineerProfile.update.mockResolvedValue({});
    m.user.findUnique.mockResolvedValue({ id: "me", password: "x", role: "ENGINEER", profile: null });
    for (const t of ["user", "engineerProfile", "portfolioProject"]) m[t].count = jest.fn().mockResolvedValue(0);
    m.portfolioFile = { count: jest.fn().mockResolvedValue(0) };
    if (usedByAnAccount) m.user.count.mockResolvedValue(1);
    await updateCoverImage("me", "https://res.cloudinary.com/clinka/image/upload/v1/covers/new_cover_789.png");
  };
  it("does not delete a picture that another account shows", async () => {
    await replace(VICTIM, true);
    expect(deleteUploadFile).not.toHaveBeenCalled();
  });
  it("deletes the old one when nobody shows it", async () => {
    await replace(OWN, false);
    expect(deleteUploadFile).toHaveBeenCalledWith(OWN);
  });
  it("and the profile's form takes no address for it", () => {
    const read = updateProfileSchema.parse({ coverImageUrl: VICTIM, coverBannerUrl: VICTIM, about: "hello" }) as Record<string, unknown>;
    expect(read.coverImageUrl).toBeUndefined();
    expect(read.coverBannerUrl).toBeUndefined();
    expect(read.about).toBe("hello");
  });
});

describe("the verification mail, asked for again by someone who cannot sign in", () => {
  beforeEach(() => jest.clearAllMocks());
  it("goes to the account's own address while it is not verified", async () => {
    m.user.findUnique.mockResolvedValue({ id: "new", email: "new@example.com", isVerified: false });
    await resendVerificationEmail("new@example.com");
    expect(sendVerificationEmail).toHaveBeenCalledWith("new", "new@example.com");
  });
  it.each([["nobody has it", null], ["it is verified already", { id: "old", email: "old@example.com", isVerified: true }]])("says the same and sends nothing when %s", async (_, user) => {
    m.user.findUnique.mockResolvedValue(user);
    await expect(resendVerificationEmail("old@example.com")).resolves.toBeUndefined();
    expect(sendVerificationEmail).not.toHaveBeenCalled();
  });
});
