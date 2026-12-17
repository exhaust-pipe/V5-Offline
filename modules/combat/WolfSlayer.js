import { HubSlayerMacro } from '../../utils/slayer/HubSlayerMacro';

new HubSlayerMacro({
    type: 'Wolf',
    description: 'Hunt Sven Packmaster I-IV in the Ruins.',
    boss: 'Sven Packmaster',
    maxTier: 4,
    area: 'Ruins',
    destination: [-225, 91, 63],
    names: ['Wolf', 'Old Wolf', 'Pack Enforcer', 'Sven Follower', 'Sven Alpha'],
    checkVisibility: false,
    boundaryCheck: (x, y, z) => x >= -300 && x <= -150 && y >= 55 && y <= 155 && z >= 25 && z <= 150,
});
