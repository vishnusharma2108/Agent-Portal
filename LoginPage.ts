import { Page } from '@playwright/test';

export class LoginPage {

  constructor(private page: Page) {}

  username = '#ctl00_MainContent_Login1_UserName';
  password = '#ctl00_MainContent_Login1_Password';
  loginButton = '#ctl00_MainContent_Login1_LoginButton';

  async navigate() {
    await this.page.goto(
      'https://driver360.evansdelivery.com/Login.aspx?ReturnUrl=https%3A%2F%2Fdriver360.evansdelivery.com%2Fdefault.aspx'
    );
  }

  async login(user: string, pwd: string) {

    await this.page.fill(this.username, user);

    await this.page.fill(this.password, pwd);

    await this.page.click(this.loginButton);
  }
}