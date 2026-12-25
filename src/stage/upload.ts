import { ct, listSeparator } from '../i18n/client';
import { Group, LoadingManager, Mesh, MeshStandardMaterial, type Object3D } from 'three';

/**
 * 使用者上傳的 3D 模型。檔案只在瀏覽器裡解析，不會上傳或儲存到伺服器。
 * 支援自成一檔的格式：.glb、.gltf（資源需內嵌）、.obj、.stl。
 */
export const ACCEPTED_EXTENSIONS = ['.glb', '.gltf', '.obj', '.stl'] as const;
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export class UploadError extends Error {}

function extensionOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i).toLowerCase();
}

export async function parseModelFile(file: File): Promise<Group> {
  const ext = extensionOf(file.name);
  if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) {
    const formats = ACCEPTED_EXTENSIONS.join(listSeparator());
    throw new UploadError(
      ext ? ct('unsupportedType', { ext, formats }) : ct('unsupportedTypeUnknown', { formats }),
    );
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new UploadError(ct('tooLarge', { size: MAX_UPLOAD_BYTES / 1024 / 1024 }));
  }

  let root: Object3D;
  if (ext === '.glb' || ext === '.gltf') {
    const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
    ]);
    // 僅限制使用者匯入的檔案，站內模型仍使用原本的載入器。
    const manager = new LoadingManager();
    let blocked = false;
    manager.setURLModifier((url) => {
      if (/^(data|blob):/i.test(url)) return url;
      blocked = true;
      throw new UploadError(ct('gltfFailed'));
    });
    const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    const data = ext === '.glb' ? await file.arrayBuffer() : await file.text();
    try {
      const gltf = await loader.parseAsync(data, '');
      // GLTFLoader 允許部分貼圖讀取失敗，仍需拒絕有外部引用的檔案。
      if (blocked) throw new UploadError(ct('gltfFailed'));
      root = gltf.scene;
    } catch (e) {
      const message = String((e as Error)?.message ?? e);
      if (/draco/i.test(message)) throw new UploadError(ct('draco'));
      throw new UploadError(ct('gltfFailed'));
    }
  } else {
    // 檔案內容損壞時 loader 會丟出技術性的錯誤，改成在地化的訊息
    try {
      if (ext === '.obj') {
        const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
        root = new OBJLoader().parse(await file.text());
      } else {
        const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
        const geometry = new STLLoader().parse(await file.arrayBuffer());
        geometry.computeVertexNormals();
        root = new Mesh(geometry, new MeshStandardMaterial());
      }
    } catch {
      throw new UploadError(ct('readFailed'));
    }
  }

  const group = new Group();
  group.add(root);
  let meshes = 0;
  group.traverse((o) => {
    // 沒有三角形的 STL 也讀得進來，但什麼都看不到
    if (o instanceof Mesh && o.geometry.getAttribute('position')?.count) meshes += 1;
  });
  if (!meshes) throw new UploadError(ct('noMesh'));
  group.updateMatrixWorld(true);
  return group;
}

/** 換上我們的材質前，先釋放模型原本的材質與貼圖 */
export function releaseOriginalMaterials(mesh: Mesh): void {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    for (const value of Object.values(m)) {
      if (value && typeof value === 'object' && 'isTexture' in value) {
        (value as { dispose(): void }).dispose();
      }
    }
    m.dispose();
  }
}

/** 釋放上傳模型的幾何（材質是視窗共用的，不在這裡釋放） */
export function disposeGeometries(root: Object3D): void {
  root.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
}
