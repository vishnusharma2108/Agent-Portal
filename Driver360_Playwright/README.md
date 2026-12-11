# Agent Portal Load Verification

This Playwright automation signs in to the Agent Portal, groups loads by agent, retrieves each load, classifies it from visible field states, and follows the Book Load confirmation flow. It records each load's login, classification, booking, processing, and error status in a separate Excel report. It never overwrites the input workbook.

## Setup

From this project directory in the VS Code terminal:

```powershell
npm install
Copy-Item .env.example .env
```

Add the portal credentials to `.env`; do not commit that file. The login username is taken from each load's first three letters, while the post-login name is configured as `shi sin`. Load IDs use the first three letters as the agent code and the remaining digits as the numeric load number (for example, `HCI112233` becomes agent code `HCI` and load number `112233`). Keep `data/loads.xlsx` in place and provide a `LoadID` column. Replace sample IDs with authorized test data before a run.

## Run

```powershell
npm run test:load-verification
```

Chromium is configured headed and serial. The run groups loads by agent in first-appearance order and processes each agent's loads in one login session. It checks login without waiting for a full page load, opens Billing in the same tab or a popup, retrieves each numeric load number, checks visible field states, records the Order Type, and clicks Book Load. It captures the complete confirmation or error message and closes the information/error popup when possible. A failed load does not block later loads while the session remains active; an expired session is logged in again before continuing. Invalid or duplicate rows are reported instead of silently dropped. Detailed progress is printed without credentials, and screenshots are saved under `reports/evidence/`.

The Excel report contains Agent Code, Load ID, Load Number, Login Status, Load Type, Book Load Status, Error Message, and Processing Status. By default, it is saved to a timestamped workbook in `reports/`. Set `REPORT_FILE` in `.env` to choose a report path; it must differ from `LOADS_FILE`. Agent Trans and Tractor Trans remain `Not checked` until those portal lookups are configured.

## Portal details needed to complete the workflow

Still needed to complete transaction verification:

1. Admin Portal URL/access, EBH navigation and flag selector, plus Tractor Trans and Agent Trans verification selectors and matching criteria.

Classification rules are maintained in `src/rules/load-rules.js`. Ambiguous states remain `MANUAL REVIEW` until their portal indicators are defined.
