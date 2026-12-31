#!/usr/bin/env python3

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SHARED = {f'utils/player/{name}.js' for name in ('Actions', 'Inventory', 'ExpectedActions', 'TradeSync')}

# Skip comments and strings. Limit click checks to inventory receivers, since macros also define their own click methods.
CALLS = re.compile(r'''
    //[^\n]* | /\*[\s\S]*?\*/ | '(?:\\.|[^'\\\n])*' | "(?:\\.|[^"\\\n])*" | `(?:\\.|[^`\\])*`
    | (?P<call>(?<![\w$.])(?:
        ChatLib\s*\.\s*command
        | Client\s*\.\s*(?:rightClick|currentGui\s*\.\s*close|setCurrentScreen)
        | Client\s*\.\s*setKey(?=\s*\(\s*['"`](?i:rightclick)['"`]\s*,)
        | Player\s*\.\s*setHeldItemIndex
        | new\s+(?:\w+\.)*Serverbound(?:UseItem(?:On)?|ContainerClick|ContainerClose|SetCarriedItem)Packet
        | (?:(?:this\.)?(?:container|inventory|inv|playerInv)|Player\s*\.\s*get(?:Container|Inventory)\s*\(\s*\))\s*\.\s*click
    ))\s*\(
''', re.VERBOSE)


def main():
    failed = False
    for folder in ('modules', 'utils'):
        for path in sorted((ROOT / folder).rglob('*.js')):
            name = path.relative_to(ROOT).as_posix()
            if name in SHARED:
                continue
            source = path.read_text(encoding='utf-8').replace('?.(', '(').replace('?.', '.')
            for match in CALLS.finditer(source):
                call = match['call']
                if not call or (name == 'utils/GameState.js' and call == 'Client.setCurrentScreen'):
                    continue
                line = source.count('\n', 0, match.start()) + 1
                label = ' '.join(call.split())
                print(f'::error file={name},line={line}::{label} bypasses utils/player/Actions.js')
                failed = True
    return int(failed)


if __name__ == '__main__':
    raise SystemExit(main())
