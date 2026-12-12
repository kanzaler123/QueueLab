module.exports = function assert(condition, message) {
  if (!condition) throw new Error(message || "JQL parser assertion failed");
};
