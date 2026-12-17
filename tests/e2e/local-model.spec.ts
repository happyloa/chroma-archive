import { expect, test } from './fixtures';

test('匯入 glTF 可讀取內嵌資料，不會額外請求外部檔案', async ({ page }) => {
  await page.goto('/years/2025/lab/');
  await expect(page.locator('#lab-viewport')).toHaveAttribute('data-stage-ready', '');
  const requests: string[] = [];
  await page.route('**/triangle.bin', async (route) => {
    requests.push(route.request().url());
    await route.abort();
  });
  const bytes = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const load = async (uri: string) =>
    page.locator('#lab-upload').setInputFiles({
      name: 'triangle.gltf',
      mimeType: 'model/gltf+json',
      buffer: Buffer.from(
        JSON.stringify({
          asset: { version: '2.0' },
          scene: 0,
          scenes: [{ nodes: [0] }],
          nodes: [{ mesh: 0 }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
          accessors: [
            {
              bufferView: 0,
              componentType: 5126,
              count: 3,
              type: 'VEC3',
              min: [0, 0, 0],
              max: [1, 1, 0],
            },
          ],
          bufferViews: [{ buffer: 0, byteLength: bytes.length }],
          buffers: [{ uri, byteLength: bytes.length }],
        }),
      ),
    });
  const status = page.locator('#lab-upload-status');
  await load('triangle.bin');
  await expect(status).toContainText('無法讀取');
  expect(requests).toEqual([]);
  await load('data:application/octet-stream;base64,' + bytes.toString('base64'));
  await expect(status).toContainText('已載入 triangle.gltf');
});
