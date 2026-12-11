class AgentPortalPage {
  constructor(page) { this.page = page; }

  async selectAgentName() {
    const fullName = process.env.AGENT_FULL_NAME;
    if (!fullName) throw new Error('Set AGENT_FULL_NAME in .env.');
    const nameField = this.page.locator('#txtCorpName');
    await nameField.fill(fullName);
    await nameField.press('Enter');
    await nameField.waitFor({ state: 'hidden', timeout: 10_000 });
  }

  async openBilling() {
    await this.page.locator('a[href*=Operations]').click();
    await this.page.waitForURL(/Operations\.aspx/i, { waitUntil: 'domcontentloaded', timeout: 20_000 });

    const context = this.page.context();
    const pagesBefore = new Set(context.pages());
    const popupPromise = this.page.waitForEvent('popup', { timeout: 8_000 }).catch(() => null);
    const contextPagePromise = context.waitForEvent('page', { timeout: 8_000 }).catch(() => null);
    const samePagePromise = this.page.waitForURL(/\/billing\/ecdefault\.aspx/i, {
      waitUntil: 'commit', timeout: 8_000,
    }).then(() => this.page).catch(() => null);
    await this.page.getByRole('link', { name: 'Billing', exact: true }).click();

    // OpenBilling() uses window.open, so the popup can first be observed at about:blank.
    // Wait for its location to settle instead of requiring a navigation event after capture.
    const openedPage = await Promise.race([popupPromise, contextPagePromise, samePagePromise]);
    const billingPage = openedPage || context.pages().find((candidate) => !pagesBefore.has(candidate)) || this.page;
    await billingPage.waitForFunction(
      () => /\/billing\/ecdefault\.aspx(?:[?#]|$)/i.test(`${location.pathname}${location.search}${location.hash}`),
      undefined,
      { timeout: 30_000 },
    );
    await billingPage.locator('body').waitFor({ state: 'visible', timeout: 10_000 });
    await billingPage.getByText('Order Information', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
    return billingPage;
  }
}

module.exports = { AgentPortalPage };
