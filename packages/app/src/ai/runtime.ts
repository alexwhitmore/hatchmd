/**
 * The parts of the chat core a conversation needs only once it runs (the
 * tools, the turn runner, local agents). chat.ts loads this file on first
 * use. It names what it takes instead of importing all of '@hatch/ai', so
 * the bundler can leave those modules out of the startup chunk.
 */
export { agentProvider, describeCall, runTurn, SYSTEM_PROMPT, vaultTools } from '@hatch/ai'
