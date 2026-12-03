/**
 * Logs errors that escaped every handler instead of letting Node terminate
 * the process (Node >= 15 exits on an unhandled promise rejection).
 */
export const registerProcessErrorHandlers = (appName: string) => {
  process.on("unhandledRejection", (reason) => {
    console.error(`[${appName}] Unhandled promise rejection:`, reason);
  });

  process.on("uncaughtException", (error) => {
    console.error(`[${appName}] Uncaught exception:`, error);
  });
};
