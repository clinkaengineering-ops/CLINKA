import { emailKey, readDeviceId, newDeviceId, DEVICE_COOKIE } from "./freeGuard";
import { isDisposableEmail } from "../../utils/disposableEmail";

describe("the mailbox behind an address", () => {
  it("Gmail: dots and +tag are the same mailbox", () => {
    expect(emailKey("A.Hmed+clinka2@Gmail.com")).toBe("ahmed@gmail.com");
    expect(emailKey("ahmed@googlemail.com")).toBe("ahmed@gmail.com");
  });
  it("other providers: +tag only (their dots are part of the name)", () => {
    expect(emailKey("a.hmed+x@outlook.com")).toBe("a.hmed@outlook.com");
    expect(emailKey("eng@office.sa")).toBe("eng@office.sa");
  });
});

describe("the browser id", () => {
  it("only a value of ours is taken", () => {
    const id = newDeviceId();
    expect(readDeviceId({ [DEVICE_COOKIE]: id })).toBe(id);
    expect(readDeviceId({ [DEVICE_COOKIE]: "x; drop table" })).toBeNull();
    expect(readDeviceId(undefined)).toBeNull();
  });
});

describe("throw-away mailboxes", () => {
  it("the known services, their sub-domains and their look-alikes", () => {
    for (const e of ["a@mailinator.com", "a@x.mailinator.com", "a@yopmail.com", "a@10minutemail.com", "a@temp-mail.org", "a@my-tempmail.xyz", "a@trashmail.ws", "a@guerrillamail.info", "a@1secmail.com"])
      expect([e, isDisposableEmail(e)]).toEqual([e, true]);
  });
  it("real mailboxes pass", () => {
    for (const e of ["a@gmail.com", "a@outlook.com", "a@yahoo.com", "a@icloud.com", "eng@clinkaeng.com", "a@temple-eng.com", "a@minutes-studio.com", "a@office.com.sa", "a@proton.me", "a@hotmail.com"])
      expect([e, isDisposableEmail(e)]).toEqual([e, false]);
  });
});
