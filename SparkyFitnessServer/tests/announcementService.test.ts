import { afterEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import announcementService, {
  parseFrontmatter,
} from '../services/announcementService.js';

describe('announcementService', () => {
  afterEach(() => vi.unstubAllEnvs());

  test('reads only the configured local announcement file', async () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'announcement-test-')
    );
    const localPath = path.join(directory, 'announcement.md');
    try {
      fs.writeFileSync(
        localPath,
        '---\nid: local-test\nactive: true\ntitle: Local notice\n---\nOffline content'
      );
      vi.stubEnv('ANNOUNCEMENT_PATH', localPath);
      expect(
        await announcementService.getLatestAnnouncement(true)
      ).toMatchObject({
        id: 'local-test',
        active: true,
        title: 'Local notice',
        message: 'Offline content',
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('returns an inactive announcement when the local file is absent', async () => {
    vi.stubEnv('ANNOUNCEMENT_PATH', '/tmp/absent-rj-sparky-announcement.md');
    expect(await announcementService.getLatestAnnouncement(true)).toMatchObject(
      {
        active: false,
        message: '',
      }
    );
  });
  test('should parse YAML frontmatter and markdown body correctly', () => {
    const md = `---
id: notice-test-123
active: true
title: Maintenance Alert
---

### System Update

We will be upgrading servers on **August 1st**.
`;

    const parsed = parseFrontmatter(md);
    expect(parsed.frontmatter.id).toBe('notice-test-123');
    expect(parsed.frontmatter.active).toBe(true);
    expect(parsed.frontmatter.title).toBe('Maintenance Alert');
    expect(parsed.body).toContain('### System Update');
    expect(parsed.body).toContain('August 1st');
  });

  test('should handle frontmatter with extra leading --- lines', () => {
    const md = `---

---
id: notice-test-456
active: true
title: Extra Line Test
---

### Content Here
`;

    const parsed = parseFrontmatter(md);
    expect(parsed.frontmatter.id).toBe('notice-test-456');
    expect(parsed.frontmatter.active).toBe(true);
    expect(parsed.frontmatter.title).toBe('Extra Line Test');
    expect(parsed.body).toContain('### Content Here');
  });

  test('should return local fallback announcement when offline or fetching', async () => {
    const result = await announcementService.getLatestAnnouncement();
    expect(result).toBeDefined();
    expect(typeof result.id).toBe('string');
    expect(typeof result.active).toBe('boolean');
    expect(typeof result.message).toBe('string');
  });
});
