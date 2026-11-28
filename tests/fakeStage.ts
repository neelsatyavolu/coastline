import * as THREE from 'three';
import type { Stage } from '../src/game/scene';

/** The parts of a stage that conditions touch, built without a GPU. */
export function fakeStage(): Stage {
  const scene = new THREE.Scene();
  scene.environmentIntensity = 1.12;
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.7, 0.45), 4.9);
  scene.add(sun);
  const skyMap = new THREE.DataTexture(new Float32Array(16), 2, 2, THREE.RGBAFormat, THREE.FloatType);
  const skyMaterial = new THREE.ShaderMaterial({ uniforms: { uSkyMap: { value: skyMap } }, fragmentShader: 'void main() {}' });
  const sky = {
    mesh: new THREE.Mesh(new THREE.BufferGeometry(), skyMaterial),
    sunDirection: new THREE.Vector3(0.6, 0.3, -0.7).normalize(),
    sunColour: new THREE.Color(1, 0.7, 0.45),
    environment: new THREE.Texture(),
    uniforms: { uSkyMap: skyMaterial.uniforms.uSkyMap, uSkyYaw: { value: 0.1 } },
  };
  const road = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.7 });
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1.2, 4.6).translate(0, 0.6, 0)));
  root.add(body);
  scene.add(root);
  return {
    scene, sky, materials: { road }, car: { root, body }, features: [],
  } as unknown as Stage;
}
