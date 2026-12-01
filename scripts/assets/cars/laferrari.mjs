// Ferrari LaFerrari (vecarz, Sketchfab). +Z forward, one mesh per material for the
// body and a node per wheel ("tire 1" to "tire 4") with tread, disc, bolts and rim;
// each caliper is its own node. Boxes are frame M.
export default {
  source: 'laferrari.glb',
  forward: '+z',
  up: '+y',
  scale: 1.0493,
  centre: [0, 0.1155],
  tyres: { material: /^tread\.00[1-4]$/ },
  wheelSplit: 'named',
  groups: [
    { group: 'spin', node: /tire [1-4]/ },
    { group: 'hub', node: /BrakeRearLeft\.00[1-4]/ },
    // The rim, its spokes, buttons and paddles; the column shroud behind stays put.
    {
      group: 'steering', material: /^(Material\.009|Interior_2\.001|Inside_stickers|sreerean_wheel_buttons|wireframe_color_0xE056562)$/,
      islandIn: { min: [0.13, 0.48, 0.28], max: [0.52, 0.86, 0.49] },
    },
    // The instrument display in the binnacle shows the game's dash.
    { group: 'screen', material: /^Inside_stickers$/, islandIn: { min: [0.17, 0.65, 0.70], max: [0.48, 0.78, 0.72] } },
    { group: 'mirrors', material: /^side_mirrors$/ },
    { group: 'lamps_head', material: /^Front_headlights\.001$/ },
    { group: 'lamps_brake', material: /^(Rear_headlights|tail_lights)$/ },
  ],
  // Each wheel has its own copy of every wheel material, and many small parts share one
  // flat black or grey: one material each saves about forty draws.
  merge: [
    { from: /^tread\.00[234]$/, to: 'tread.001' },
    { from: /^disc\.00[456]$/, to: 'disc.003' },
    { from: /^visse\.01[123]$/, to: 'visse.009' },
    { from: /^rim\.00[234]$/, to: 'rim.001' },
    { from: /^Material\.(116|119|122)$/, to: 'Material.113' },
    { from: /^Material\.14[457]$/, to: 'Material.146' },
    {
      from: /^(black_2|black\.00[57]|Rear_something|rear_black_something|hood_black|Under|under_carreage|breake_chrome_2|seat_belt_lock|Material\.11[1245]|Material\.1(17|18|20|21)|wireframe_color_0xE05656[02])$/,
      to: 'black',
    },
    { from: /^wireframe_color_0x(E05656|57E0C6|8606062|E0C6571|E5A6D7|1C59B11|B11C95|1C59B13|1C59B14|8606063)$|^(Material\.019|run_lights|break_lights\.001|int_mirror)$/, to: 'wireframe_color_0xE0C657' },
    // Flat red pieces round the tail lamps.
    { from: /^(breake_lights_chrom|break_lights_glasses)$/, to: 'red_light' },
  ],
  // The tyres alone are 180k of 587k triangles.
  simplify: [
    { material: /^tread\.00[1-4]$/, ratio: 0.2, error: 0.03 },
    { material: /^disc\.00[3-6]$/, ratio: 0.4, error: 0.01 },
    { material: /^Logos$/, ratio: 0.5, error: 0.002 },
    { material: /^(Viper|chrome)$/, ratio: 0.5, error: 0.002 },
    { material: /^visse\.0(09|1[123])$/, ratio: 0.35, error: 0.01 },
    { material: /^Material\.14[4-7]$/, ratio: 0.3, error: 0.01 },
    { material: /^Carbon_fiber$|^Material\.009$/, ratio: 0.6, error: 0.002 },
  ],
  textures: { size: 1024, quality: 80 },
  screenUv: 'planar',
  steeringRake: 15,
};
