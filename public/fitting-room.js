import * as THREE from "/vendor/three.module.js";
import { products } from "./catalog.js";

const canvas = document.querySelector("#fit-canvas");
const status = document.querySelector(".render-status");
const garmentSelect = document.querySelector("#fit-garment");
const measurements = Object.fromEntries(["height", "bust", "waist", "hips"].map((key) => [key, document.querySelector(`#fit-${key}`)]));
const container = canvas.parentElement;
const bodyColor = "#b68d76";
const mannequinMaterial = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.84 });
const garmentMaterials = new Map();
let renderer;
let scene;
let camera;
let model;
let pointer;

try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  scene = new THREE.Scene();
  scene.background = new THREE.Color("#e7e2d9");
  camera = new THREE.PerspectiveCamera(33, 1, 0.1, 30);
  camera.position.set(0, 0.95, 4.25);
  camera.lookAt(0, 0.95, 0);

  scene.add(new THREE.HemisphereLight("#fff8ed", "#77716a", 2.0));
  const keyLight = new THREE.DirectionalLight("#fff2df", 3.2);
  keyLight.position.set(-2.5, 4, 3.5);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight("#d9e3ed", 1.1);
  fillLight.position.set(2.4, 1.9, -2.5);
  scene.add(fillLight);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1.15, 64),
    new THREE.MeshStandardMaterial({ color: "#d5d0c8", roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  floor.scale.set(1, 0.42, 1);
  scene.add(floor);

  model = new THREE.Group();
  scene.add(model);
  resize();
  updateModel();
  status.textContent = "Local 3D preview ready · stylized mannequin";
  renderer.render(scene, camera);
} catch (error) {
  console.warn("The fitting-room preview could not initialize:", error.message);
  status.textContent = "3D preview needs a browser with WebGL enabled. The rest of the store is still available.";
  canvas.hidden = true;
}

function resize() {
  if (!renderer) return;
  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  renderer.render(scene, camera);
}

function cmRadius(value) {
  return value / (Math.PI * 200);
}

function loft(profile, material, radialSegments = 56, fold = 0) {
  const vertices = [];
  const uvs = [];
  const indices = [];
  profile.forEach((ring, ringIndex) => {
    for (let segment = 0; segment <= radialSegments; segment += 1) {
      const angle = (segment / radialSegments) * Math.PI * 2;
      const foldAmount = 1 + Math.sin(angle * 10 + ringIndex * 0.55) * fold;
      vertices.push(
        Math.sin(angle) * ring.rx * foldAmount,
        ring.y,
        Math.cos(angle) * ring.rz * foldAmount
      );
      uvs.push(segment / radialSegments, ringIndex / Math.max(1, profile.length - 1));
      if (ringIndex < profile.length - 1 && segment < radialSegments) {
        const index = ringIndex * (radialSegments + 1) + segment;
        const next = index + radialSegments + 1;
        indices.push(index, index + 1, next, index + 1, next + 1, next);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function limbBetween(parent, start, end, topRadius, bottomRadius, material, radialSegments = 20) {
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(topRadius, bottomRadius, length, radialSegments, 1);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  parent.add(mesh);
  return mesh;
}

function sphere(parent, x, y, z, scale, material) {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 20), material);
  mesh.position.set(x, y, z);
  mesh.scale.set(...scale);
  parent.add(mesh);
  return mesh;
}

function addBody(parent, body) {
  const bust = cmRadius(body.bust);
  const waist = cmRadius(body.waist);
  const hips = cmRadius(body.hips);
  const torso = loft([
    { y: 0.67, rx: hips * 0.96, rz: hips * 0.68 },
    { y: 0.78, rx: hips, rz: hips * 0.71 },
    { y: 0.91, rx: waist * 1.03, rz: waist * 0.75 },
    { y: 1.02, rx: waist, rz: waist * 0.74 },
    { y: 1.17, rx: bust * 0.91, rz: bust * 0.7 },
    { y: 1.31, rx: bust, rz: bust * 0.72 },
    { y: 1.4, rx: bust * 0.97, rz: bust * 0.7 },
    { y: 1.5, rx: 0.17, rz: 0.095 },
    { y: 1.55, rx: 0.09, rz: 0.075 }
  ], mannequinMaterial);
  parent.add(torso);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.17, 24), mannequinMaterial);
  neck.position.y = 1.61;
  parent.add(neck);
  sphere(parent, 0, 1.79, 0, [0.105, 0.135, 0.102], mannequinMaterial);
  sphere(parent, 0, 1.866, -0.005, [0.108, 0.072, 0.106], new THREE.MeshStandardMaterial({ color: "#332d2a", roughness: 0.95 }));

  for (const side of [-1, 1]) {
    limbBetween(parent, new THREE.Vector3(side * 0.085, 0.77, 0), new THREE.Vector3(side * 0.105, 0.12, 0.01), 0.078, 0.054, mannequinMaterial);
    sphere(parent, side * 0.105, 0.105, 0.045, [0.065, 0.045, 0.12], mannequinMaterial);
    limbBetween(parent, new THREE.Vector3(side * 0.165, 1.45, 0), new THREE.Vector3(side * 0.235, 1.12, 0.005), 0.066, 0.052, mannequinMaterial);
    limbBetween(parent, new THREE.Vector3(side * 0.235, 1.12, 0.005), new THREE.Vector3(side * 0.285, 0.82, 0.045), 0.052, 0.038, mannequinMaterial);
    sphere(parent, side * 0.285, 0.79, 0.045, [0.043, 0.073, 0.035], mannequinMaterial);
  }
}

function garmentMaterial(product) {
  if (!garmentMaterials.has(product.id)) {
    garmentMaterials.set(product.id, new THREE.MeshStandardMaterial({
      color: product.color,
      roughness: product.garment === "silk" ? 0.43 : 0.72,
      metalness: 0,
      side: THREE.DoubleSide
    }));
  }
  return garmentMaterials.get(product.id);
}

function addSleeves(parent, material) {
  for (const side of [-1, 1]) {
    limbBetween(parent, new THREE.Vector3(side * 0.174, 1.43, 0.005), new THREE.Vector3(side * 0.237, 1.12, 0.01), 0.078, 0.06, material);
    limbBetween(parent, new THREE.Vector3(side * 0.237, 1.12, 0.01), new THREE.Vector3(side * 0.282, 0.84, 0.035), 0.06, 0.042, material);
  }
}

function addTailoredGarment(parent, product) {
  const fabric = garmentMaterial(product);
  const bust = cmRadius(product.fit.bust);
  const waist = cmRadius(product.fit.waist);
  const hips = cmRadius(product.fit.hips);
  const yHem = product.garment === "dress" ? 0.14 : product.garment === "coat" ? 0.38 : product.garment === "jacket" ? 0.86 : 0.95;
  const flare = product.garment === "dress" ? 1.24 : product.garment === "coat" ? 1.08 : 1;
  const garment = loft([
    { y: yHem, rx: hips * flare, rz: hips * 0.71 * flare },
    ...(yHem < 0.7 ? [{ y: 0.62, rx: hips * 1.04, rz: hips * 0.71 }] : []),
    ...(yHem < 0.84 ? [{ y: 0.78, rx: hips, rz: hips * 0.71 }] : []),
    { y: Math.max(yHem + 0.06, 0.92), rx: waist * 1.02, rz: waist * 0.75 },
    { y: Math.max(yHem + 0.12, 1.04), rx: waist * 1.03, rz: waist * 0.75 },
    { y: 1.18, rx: bust * 0.93, rz: bust * 0.71 },
    { y: 1.32, rx: bust * 1.035, rz: bust * 0.74 },
    { y: 1.43, rx: 0.175, rz: 0.103 },
    { y: 1.48, rx: 0.084, rz: 0.076 }
  ], fabric, 64, 0.012);
  parent.add(garment);
  if (["jacket", "coat"].includes(product.garment)) addSleeves(parent, fabric);
  if (product.garment === "jacket") {
    const lapelMaterial = new THREE.MeshStandardMaterial({ color: "#444943", roughness: 0.82, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0.19);
      shape.lineTo(side * 0.13, 0.37);
      shape.lineTo(side * 0.015, 0.43);
      shape.closePath();
      const lapel = new THREE.Mesh(new THREE.ShapeGeometry(shape), lapelMaterial);
      lapel.position.set(side * 0.02, 1.03, bust * 0.74 + 0.006);
      parent.add(lapel);
    }
  }
}

function addTrousers(parent, product) {
  const fabric = garmentMaterial(product);
  const hip = cmRadius(product.fit.hips);
  parent.add(loft([
    { y: 0.66, rx: hip * 0.94, rz: hip * 0.69 },
    { y: 0.75, rx: hip, rz: hip * 0.71 },
    { y: 0.85, rx: cmRadius(product.fit.waist) * 1.04, rz: cmRadius(product.fit.waist) * 0.75 }
  ], fabric));
  for (const side of [-1, 1]) {
    limbBetween(parent, new THREE.Vector3(side * 0.09, 0.72, 0), new THREE.Vector3(side * 0.105, 0.08, 0), 0.085, 0.058, fabric, 32);
  }
}

function addBag(parent, product) {
  const material = garmentMaterial(product);
  const bag = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.2, 0.09), material);
  bag.position.set(0.28, 0.94, 0.12);
  parent.add(bag);
  const strap = new THREE.Mesh(
    new THREE.TorusGeometry(0.11, 0.012, 8, 40, Math.PI),
    new THREE.MeshStandardMaterial({ color: "#4b362b", roughness: 0.8 })
  );
  strap.position.set(0.24, 1.04, 0.105);
  strap.rotation.z = Math.PI;
  parent.add(strap);
}

function disposeGroup(group) {
  while (group.children.length) {
    const child = group.children.pop();
    child.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material && ![mannequinMaterial, ...garmentMaterials.values()].includes(node.material)) {
        if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose());
        else node.material.dispose();
      }
    });
  }
}

function updateModel() {
  if (!renderer) return;
  disposeGroup(model);
  const body = Object.fromEntries(Object.entries(measurements).map(([key, input]) => [key, Number(input.value)]));
  const product = products.find((entry) => entry.id === garmentSelect.value) || products[0];
  model.scale.y = body.height / 170;
  addBody(model, body);
  if (product.garment === "trousers") addTrousers(model, product);
  else if (product.garment === "bag") addBag(model, product);
  else addTailoredGarment(model, product);
  renderer.render(scene, camera);
}

function resetView() {
  if (!model || !camera) return;
  model.rotation.set(0, 0, 0);
  camera.position.set(0, 0.95, 4.25);
  camera.lookAt(0, 0.95, 0);
  renderer.render(scene, camera);
}

if (renderer) {
  window.addEventListener("resize", resize);
  window.addEventListener("atelier-fit-change", (event) => {
    if (event.detail.valid) updateModel();
  });
  document.querySelector(".reset-fit-view").addEventListener("click", resetView);

  canvas.addEventListener("pointerdown", (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!pointer) return;
    model.rotation.y += (event.clientX - pointer.x) * 0.009;
    model.rotation.x = THREE.MathUtils.clamp(model.rotation.x + (event.clientY - pointer.y) * 0.004, -0.25, 0.25);
    pointer = { x: event.clientX, y: event.clientY };
    renderer.render(scene, camera);
  });
  canvas.addEventListener("pointerup", () => { pointer = null; });
  canvas.addEventListener("pointercancel", () => { pointer = null; });
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    camera.position.z = THREE.MathUtils.clamp(camera.position.z + event.deltaY * 0.003, 2.5, 5.5);
    renderer.render(scene, camera);
  }, { passive: false });
}
