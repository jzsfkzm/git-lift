import { describe, expect, it } from '@jest/globals';
import { commitRequest } from './commit-request.js';

describe('commit requests', () => {
  it('accepts inclusive diff line ranges and rejects malformed ranges', () => {
    expect(
      commitRequest(
        JSON.stringify({
          commits: [
            {
              commit: 'first',
              lines: [
                {
                  path: 'file',
                  ranges: [
                    [8, 10],
                    [12, 12],
                  ],
                },
              ],
            },
          ],
        }),
      ),
    ).toEqual({
      groups: [
        {
          message: 'first',
          changes: [
            {
              path: 'file',
              ranges: [
                [8, 10],
                [12, 12],
              ],
            },
          ],
        },
      ],
    });
    expect(() =>
      commitRequest(
        JSON.stringify({
          commits: [
            { commit: 'bad', lines: [{ path: 'file', ranges: [[9, 8]] }] },
          ],
        }),
      ),
    ).toThrow('Invalid commit proposal');
  });
  it('accepts numbered change blocks and rejects invalid numbers', () => {
    expect(
      commitRequest(
        JSON.stringify({
          commits: [
            { commit: 'first', blocks: [{ path: 'file', block: 1 }] },
            { commit: 'second', blocks: [{ path: 'file', block: 2 }] },
          ],
        }),
      ),
    ).toEqual({
      groups: [
        { message: 'first', changes: [{ path: 'file', block: 1 }] },
        { message: 'second', changes: [{ path: 'file', block: 2 }] },
      ],
    });
    expect(() =>
      commitRequest(
        JSON.stringify({
          commits: [{ commit: 'bad', blocks: [{ path: 'file', block: 0 }] }],
        }),
      ),
    ).toThrow('Invalid commit proposal');
  });
});
