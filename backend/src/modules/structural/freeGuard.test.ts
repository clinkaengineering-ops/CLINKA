import { emailKey, readDeviceId, newDeviceId, DEVICE_COOKIE, ipKey } from "./freeGuard";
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

describe("the network address as stored", () => {
  it("is a hash, the same for the same address and never the address itself", () => {
    const k = ipKey("156.214.10.7");
    expect(k).toMatch(/^[a-f0-9]{32}$/);
    expect(k).toBe(ipKey("::ffff:156.214.10.7"));
    expect(k).not.toBe(ipKey("156.214.10.8"));
  });
  it("IPv6: one line (/64) is one network whatever the device part", () => {
    expect(ipKey("2a01:0db8:12:34:aaaa:bbbb:cccc:dddd")).toBe(ipKey("2a01:db8:12:34::1"));
    expect(ipKey("2a01:db8:12:34::1")).not.toBe(ipKey("2a01:db8:12:35::1"));
  });
  it("the machine itself and an empty address are no network", () => {
    expect(ipKey("::1")).toBeNull();
    expect(ipKey("127.0.0.1")).toBeNull();
    expect(ipKey(undefined)).toBeNull();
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
