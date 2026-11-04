/**
 * DI tokens for the gateway module.
 *
 * Each agent client receives its own typed config block from the config file,
 * which keeps the clients trivial to mock in unit tests.
 */

export const GATEWAY_CONFLUENCE_CONFIG = Symbol('GATEWAY_CONFLUENCE_CONFIG');
export const GATEWAY_JIRA_CONFIG = Symbol('GATEWAY_JIRA_CONFIG');
export const GATEWAY_FILESYSTEM_CONFIG = Symbol('GATEWAY_FILESYSTEM_CONFIG');
