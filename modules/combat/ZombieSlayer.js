import { HubSlayerMacro } from '../../utils/slayer/HubSlayerMacro';
import { AtonedHorrorBoss } from './slayer/AtonedHorrorBoss';

new HubSlayerMacro({
    type: 'Zombie',
    description: 'Hunt Revenant Horrors I-IV and Atoned Horrors V in the Crypts.',
    boss: 'Revenant Horror',
    maxTier: 5,
    bossModules: { 5: AtonedHorrorBoss },
    area: 'Crypts',
    destination: [-146, 56, -100],
    names: ['Crypt Ghoul', 'Golden Ghoul', 'Revenant Sycophant', 'Revenant Champion', 'Deformed Revenant', 'Atoned Champion', 'Atoned Revenant'],
    checkVisibility: false,
    boundaryCheck: (x, y, z) => x >= -180 && x <= -30 && y >= 30 && y <= 67 && z >= -160 && z <= -55,
});
