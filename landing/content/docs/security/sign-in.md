# Signing in safely

Turn on two-factor sign-in so a stolen password is not enough, keep your recovery codes, and know what to do when you are locked out.

## Two-factor sign-in

**Settings** (the gear next to your name) → **Security** → **Two-factor sign-in** → **Turn on**.

1. Confirm it is you with your password, then **Continue**.
2. Scan the QR code with an authenticator app (1Password, Google Authenticator, Authy…). Can't scan it? Type the key shown under it into the app.
3. Enter the 6-digit code the app shows.

Signing in then takes your password and a code from the app. The codes are standard TOTP (30 seconds), and each works once.

## Recovery codes

When you turn it on you get 10 recovery codes. If you lose your phone, each signs you in once: on the sign-in page, **Use a recovery code**.

- **Download** them or write them down, then **I've saved them**. They aren't shown again.
- The Security page says how many are left. **Make new codes** gives you a fresh set, and the old ones stop working.

## Forgot your password

On the sign-in page, **Forgot your password?**, then your account's email.

- A server that sends email mails you a link to choose a new password. It works for one hour.
- A server without email shows your request to its admins under **Password reset requests** in **Settings → People**. They **Make reset link** and send it to you.

Using the link signs you out everywhere else. Two-factor sign-in, if you use it, stays on.

## Locked out

- **Lost your phone and your recovery codes:** an admin can turn off your two-factor sign-in in **Settings → People**. Turn it on again from **Security** afterwards.
- **The owner, with no other admin:** on the server's machine, run:

```bash
scraptron reset-link you@example.com
```

It prints a one-hour reset link. It needs the server's database, so run it where the server runs.

## Good to know

- Passwords need at least 10 characters. **Change password** on the same **Security** page signs you out on your other browsers.
- The two-factor secrets are kept encrypted with `secret.key` in Scraptron's folder. Keep it with your [backups](/docs/running/backups): a backup made with `scraptron backup` includes it.

See also [what runs where](/docs/security/overview) and [people and roles](/docs/running/people).
