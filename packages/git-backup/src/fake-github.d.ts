/** Types for fake-github.js, which stays plain JavaScript so browser tests can inject it into a page */
export interface FakeGitHub {
  repo: { owner: string; name: string; private: boolean }
  calls: string[]
  /** Files on the branch now: path -> text */
  files(branch?: string): Record<string, string>
  commitCount(branch?: string): number
  fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
}

export function createFakeGitHub(opts?: { owner?: string; repo?: string; private?: boolean }): FakeGitHub
