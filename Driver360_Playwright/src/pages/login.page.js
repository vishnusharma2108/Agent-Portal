class LoginPage {
  constructor(page) { this.page = page; }

  async open() {
    if (!process.env.AGENT_PORTAL_URL) throw new Error('AGENT_PORTAL_URL is not configured.');
    await this.page.goto(process.env.AGENT_PORTAL_URL, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  }

  async login(username = process.env.AGENT_PORTAL_USERNAME) {
    const password = process.env.AGENT_PORTAL_PASSWORD;
    if (!username || !password) throw new Error('Set AGENT_PORTAL_USERNAME and AGENT_PORTAL_PASSWORD in .env.');
    const usernameField = this.page.locator('#username');
    const passwordField = this.page.locator('#password');
    await usernameField.waitFor({ state: 'visible', timeout: 8_000 });
    const loginUrl = this.page.url();
    await usernameField.fill(username);
    await passwordField.fill(password);
    await this.page.locator('#LoginButton').click({ noWaitAfter: true });

    const outcome = await this.page.waitForFunction((initialUrl) => {
      const usernameInput = document.querySelector('#username');
      const loginFormVisible = Boolean(usernameInput && usernameInput.getClientRects().length &&
        getComputedStyle(usernameInput).visibility !== 'hidden');
      const bodyText = document.body?.innerText || '';
      const errorLine = bodyText.split(/\r?\n/).map((line) => line.trim()).find((line) =>
        /invalid.*(?:username|user|password|credential)|incorrect.*(?:username|user|password|credential)|login failed|unable to login|authentication failed|not authorized|credentials?.*(?:invalid|incorrect)/i.test(line));

      if (loginFormVisible && errorLine) return { success: false, error: errorLine };
      if (!loginFormVisible && location.href !== initialUrl) return { success: true, error: '' };
      return false;
    }, loginUrl, { timeout: 10_000 }).catch(() => null);

    if (!outcome) {
      const message = await this.loginErrorMessage();
      return { success: false, error: message || 'Login page remained open after submitting credentials.' };
    }
    return outcome.jsonValue();
  }

  async isLoginPage() {
    return this.page.locator('#username').isVisible().catch(() => false);
  }

  async loginErrorMessage() {
    const bodyText = await this.page.locator('body').innerText().catch(() => '');
    const errorLine = bodyText.split(/\r?\n/).map((line) => line.trim()).find((line) =>
      /invalid.*(?:username|user|password|credential)|incorrect.*(?:username|user|password|credential)|login failed|unable to login|authentication failed|not authorized|credentials?.*(?:invalid|incorrect)/i.test(line));
    return errorLine || '';
  }
}

module.exports = { LoginPage };
