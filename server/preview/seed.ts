import type { PreviewFixture } from './fixtures';
import { requestPb } from './pb';

export interface SeededFixture {
  id: string;
  name: string;
  passphrase?: string;
}

export async function seedFixtures(
  pbBaseUrl: string,
  fixtures: PreviewFixture[],
): Promise<SeededFixture[]> {
  const seeded: SeededFixture[] = [];
  for (const fixture of fixtures) {
    const response = await requestPb(pbBaseUrl, '/api/collections/characters/records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(fixture.data),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Fixture seed failed for ${fixture.name}: PocketBase returned ${response.status}${text ? ` (${text.slice(0, 300)})` : ''}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Fixture seed failed for ${fixture.name}: PocketBase returned invalid JSON`);
    }
    const record = parsed as { id?: unknown; name?: unknown };
    if (typeof record.id !== 'string' || !/^[A-Za-z0-9]{15}$/.test(record.id)) {
      throw new Error(`Fixture seed failed for ${fixture.name}: PocketBase returned an invalid id`);
    }
    seeded.push({
      id: record.id,
      name: typeof record.name === 'string' ? record.name : fixture.name,
      passphrase: fixture.passphrase,
    });
  }
  return seeded;
}
