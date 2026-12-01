// 2014 Porsche 918 Spyder (UniBlend, Sketchfab; packed by vecarz). +Z forward, in
// metres, left-hand drive, one node per named part; the wheels sit under rig joints
// (`DEF-Wheel.Ft.L` and so on), which `readParts` walks. Boxes are frame M.

export default {
  source: '918.glb',
  forward: '+z',
  up: '+y',
  scale: 1,
  centre: [0, 0.38],
  tyres: { material: /^Tyre__Dirt_Version$/ },
  wheelSplit: 'named',
  corners: { FL: /\.Ft\.L_/, FR: /\.Ft\.R_/, RL: /\.Bk\.L_/, RR: /\.Bk\.R_/ },
  groups: [
    // A see-through roof copy (alpha 0) and the seat-back lettering.
    { group: 'hidden', material: /^(Window_Glass_not_transparent|INT_Seat_Logo)$/ },
    // Decal slivers on the hubs and calipers (2 to 6 triangles each) would cost eight draws.
    { group: 'hidden', node: /DEF-Wheel\./, material: /^Detail$/ },
    // Calipers steer with the wheel but do not spin.
    { group: 'hub', node: /DEF-Wheel\..*\/Caliper (front|rear)/ },
    { group: 'spin', node: /DEF-Wheel(Brake)?\./ },
    // The wheel, its trim and stitching; `.008` and `.009` are door stitches.
    { group: 'steering', node: /Steering wheel(\.00[1-7])?_|Stich - steering wheel|Steering trim/ },
    // The dials behind the wheel show the game's dash; the centre display keeps its picture.
    { group: 'screen', node: /\/Gauge_\d+\// },
    { group: 'mirrors', material: /^Mirror$/ },
    // The lamp modules inside the clear headlamp covers.
    { group: 'lamps_head', node: /Headlight\.00[58]_/ },
    // The red lamp bodies under the tail lens, and the high centre lamp.
    { group: 'lamps_brake', node: /Tail lights\.(00[89]|002)_/ },
  ],
  // Look-alike materials share a draw.
  merge: [
    { from: /^(Plastic_-_Glossy_Green|Steering_wheel_Trim|Plastic_-_Glossy_BlackLights)$/, to: 'Plastic_-_Glossy_Black' },
    { from: /^Emissive-Green$/, to: 'LCD_Emissive' },
    { from: /^Glass_Bumped_2$/, to: 'Glass_Bumped' },
    { from: /^Interior_Detail_-_(Matte|Palstic)$/, to: 'Interior_Detail' },
    { from: /^Stich$/, to: 'Stich_-_All' },
  ],
  // Its chrome is drawn see-through (alpha 0.05) in the source.
  materials: [{ match: /^Metal_-_Chrome$/, edit: (m) => m.setAlphaMode('OPAQUE') }],
  textures: { size: 1024, quality: 80 },
  screenUv: 'planar',
  steeringRake: 15,
};
