import { test, expect } from '@playwright/test';

const URL =
  'https://driver360.evansdelivery.com/Login.aspx?ReturnUrl=https%3A%2F%2Fdriver360.evansdelivery.com%2Fdefault.aspx';

test.describe('Driver360 Login Tests', () => {

  test.beforeEach(async ({ page }) => {
    await page.goto(URL);
  });

  test('TC01 - Blank Username and Password', async ({ page }) => {

    await page.click('#ctl00_MainContent_Login1_LoginButton');

    // Validation/Error check
    await expect(page).toHaveURL(/Login.aspx/);
  });

  test('TC02 - Invalid Username and Valid Password', async ({ page }) => {

    await page.fill(
      '#ctl00_MainContent_Login1_UserName',
      'invaliduser'
    );

    await page.fill(
      '#ctl00_MainContent_Login1_Password',
      'hci'
    );

    await page.click('#ctl00_MainContent_Login1_LoginButton');

    await expect(page).toHaveURL(/Login.aspx/);
  });

  test('TC03 - Valid Username and Invalid Password', async ({ page }) => {

    await page.fill(
      '#ctl00_MainContent_Login1_UserName',
      'hci'
    );

    await page.fill(
      '#ctl00_MainContent_Login1_Password',
      'invalidpwd'
    );

    await page.click('#ctl00_MainContent_Login1_LoginButton');

    await expect(page).toHaveURL(/Login.aspx/);
  });

  test('TC04 - Invalid Username and Invalid Password', async ({ page }) => {

    await page.fill(
      '#ctl00_MainContent_Login1_UserName',
      'invaliduser'
    );

    await page.fill(
      '#ctl00_MainContent_Login1_Password',
      'invalidpwd'
    );

    await page.click('#ctl00_MainContent_Login1_LoginButton');

    await expect(page).toHaveURL(/Login.aspx/);
  });

  test('TC05 - Valid Username and Valid Password', async ({ page }) => {

    await page.fill(
      '#ctl00_MainContent_Login1_UserName',
      'hci'
    );

    await page.fill(
      '#ctl00_MainContent_Login1_Password',
      'hci'
    );

    await page.click('#ctl00_MainContent_Login1_LoginButton');

    // Verify successful login
    await expect(page).toHaveURL(/default.aspx/);
  });

});