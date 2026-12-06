const PREFIX = "[RAJ AI]";

export const logger = {
  info(...args) {
    console.log(PREFIX, ...args);
  },
  warn(...args) {
    console.warn(PREFIX, ...args);
  },
  error(...args) {
    console.error(PREFIX, ...args);
  },
  debug(...args) {
    if (globalThis.__RAJ_DEBUG__) console.debug(PREFIX, ...args);
  },
};

export default logger;
