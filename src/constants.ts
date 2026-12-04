import * as emoji from "node-emoji";
import { Markup } from "telegraf";

export enum COMMAND_NAMES {
  START = "start",
  TRANSACTIONS = "transactions",
  BALANCE = "balance",
  SAVINGS_GOAL = "savings_goal",
  BUDGET = "budget",
  ANALYTICS = "analytic",
  REMIND = "remind",
  HISTORY = "history",
  CURRENCY = "currency",
  CONNECT = "connect",
  PRIVACY = "privacy",
  EXPORT = "export",
  DELETE_MY_DATA = "delete_my_data",
  RECURRING = "recurring",
  WEEK = "week",
}

export enum SCENES_NAMES {
  EXPENSES_SCENE = "EXPENSES_SCENE",
  INCOME_SCENE = "INCOME_SCENE",
  TRANSACTIONS_SCENE = "TRANSACTIONS_SCENE",
  SAVINGS_GOAL_SCENE = "SAVINGS_GOAL_SCENE",
  ANALYTICS_SCENE = "ANALYTICS_SCENE",
  RECURRING_SCENE = "RECURRING_SCENE",

  EXIT_FROM_SCENE = "EXIT",
}

export const commands = Object.freeze([
  {
    command: COMMAND_NAMES.START,
    description: "Start command",
  },
  {
    command: COMMAND_NAMES.TRANSACTIONS,
    description: "Show and edit recent transactions",
  },
  {
    command: COMMAND_NAMES.BALANCE,
    description:
      "Show spent today, savings goal, monthly income and spending status",
  },
  {
    command: COMMAND_NAMES.SAVINGS_GOAL,
    description: "Set monthly savings goal (daily limit is auto-calculated)",
  },
  {
    command: COMMAND_NAMES.BUDGET,
    description: "Monthly budgets per category (warns at 70% and 100%)",
  },
  {
    command: COMMAND_NAMES.ANALYTICS,
    description: "Download monthly analytics report for any month",
  },
  {
    command: COMMAND_NAMES.WEEK,
    description: "Weekly summary and month-end savings forecast",
  },
  {
    command: COMMAND_NAMES.HISTORY,
    description: "Browse past months: income, expenses and savings",
  },
  {
    command: COMMAND_NAMES.RECURRING,
    description: "Rent, subscriptions: recorded automatically on their day",
  },
  {
    command: COMMAND_NAMES.CURRENCY,
    description: "Main currency and travel mode (amounts in another currency)",
  },
  {
    command: COMMAND_NAMES.CONNECT,
    description: "Record phone payments automatically (iPhone and Android)",
  },
  {
    command: COMMAND_NAMES.REMIND,
    description: "Reminders and the Sunday weekly summary with a forecast",
  },
  {
    command: COMMAND_NAMES.EXPORT,
    description: "Download all your data as an Excel file",
  },
  {
    command: COMMAND_NAMES.DELETE_MY_DATA,
    description: "Delete all your data from the bot",
  },
  {
    command: COMMAND_NAMES.PRIVACY,
    description: "What the bot stores and how it is protected",
  },
]);

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Products",
  "Cafe",
  "Transport",
  "Home",
  "Health",
  "Entertainment",
  "Other",
];

export const DEFAULT_INCOME_CATEGORIES = [
  "Salary",
  "Freelance",
  "Bonus",
  "Gift",
  "Other",
];

export const DEFAULT_VALUE_SCENE_LIFECYCLE_IN_SECONDS = 30;

export const regexAllSymbols = new RegExp(
  // eslint-disable-next-line no-useless-escape
  /[\/+\-!@#$%^&*()_+=[\]{};:'",.<>?\\|`~]/,
);

export const regexStrictNumber = new RegExp(/^\d+(\.\d+)?$/);

export const regexSlash = new RegExp(/\//);

export const transactionDefaultFormatDate = "dd-MM-yyyy";

export const dailyReportCRONMask = "* * * * *";
// * * * * * - one minute

export const EXIT_BUTTON = Markup.button.callback(
  `Exit ${emoji.get("door")}`,
  SCENES_NAMES.EXIT_FROM_SCENE,
);

export const COME_BACK_MESSAGE = `You've come back at home commands ${emoji.get(
  "house",
)}`;

export const START_COMMAND_MESSAGE = `
Add expenses and income in seconds.

Just send an amount in format:
5
5 products
+1000 salary

Commands:

1) ${emoji.get("bar_chart")} /${COMMAND_NAMES.BALANCE} - balance overview;

2) ${emoji.get("bar_chart")} /${COMMAND_NAMES.ANALYTICS} - download monthly analytics for any month;

3) ${emoji.get("calendar")} /${COMMAND_NAMES.SAVINGS_GOAL} - monthly goal and limit;
   ${emoji.get("dart")} /${COMMAND_NAMES.BUDGET} - monthly budget per category, e.g. /${COMMAND_NAMES.BUDGET} Cafe 150;

4) ${emoji.get("receipt")} /${COMMAND_NAMES.TRANSACTIONS} - view and edit transactions;

5) ${emoji.get("calendar")} /${COMMAND_NAMES.HISTORY} - past months summaries and reports;

6) ${emoji.get("bell")} /${COMMAND_NAMES.REMIND} - recurring expense reminders;
   Note: reminders use your shared timezone; otherwise UTC.
   ${emoji.get("crystal_ball")} Every Sunday evening you get a weekly summary with a month-end forecast (or any time with /${COMMAND_NAMES.WEEK}); turn it off with /${COMMAND_NAMES.REMIND} off weekly.

7) ${emoji.get("currency_exchange")} /${COMMAND_NAMES.CURRENCY} - main currency and travel mode.
   Paying in another currency? Add it to the amount: 12 usd, $12, 12€.

8) ${emoji.get("credit_card")} /${COMMAND_NAMES.CONNECT} - record phone payments automatically.
   ${emoji.get("repeat")} /${COMMAND_NAMES.RECURRING} - rent and subscriptions, recorded on their day.

9) ${emoji.get("lock")} /${COMMAND_NAMES.PRIVACY} - what is stored; /${COMMAND_NAMES.EXPORT} - download your data; /${COMMAND_NAMES.DELETE_MY_DATA} - delete it.

`;

export const TRANSACTION_RULES_MESSAGE = `
${emoji.get(
  "warning",
)} Please enter the amount according to the following rules ${emoji.get(
  "warning",
)}

${emoji.get("exclamation")} Only numbers. For instance, *1*, *3.19*;

${emoji.get("exclamation")} Number value can't be less 0 or be equal 0;

${emoji.get("exclamation")} Without symbols and spaces;`;
