import { bake } from '../../../../shared/client/bake.js';

export function settle(group) {
  const moving = group.children.filter(child => child.isGroup);
  for (const part of moving) group.remove(part);
  const still = bake(group);
  group.clear();
  for (const part of [...still.children, ...moving]) group.add(part);
  for (const part of moving) settle(part);
  return group;
}

export function release(group) {
  group.traverse(mesh => {
    if (mesh.userData.parts) mesh.geometry.dispose();
  });
}
