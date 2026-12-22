import initRDKit from '@rdkit/rdkit';
import type { MainModule } from '@rdkit/rdkit';
import rdkitWasmUrl from '@rdkit/rdkit/RDKit_minimal.wasm?url';
import { none, some } from '../core/result.ts';
import type { Option } from '../core/result.ts';

let rdkit: Promise<MainModule> | undefined;
const drawings = new Map<string, string>();
let characters = 0;
const MAX_DRAWINGS = 64;
const MAX_CHARACTERS = 1_000_000;

function module(): Promise<MainModule> {
    if (rdkit) return rdkit;
    const pending = initRDKit({ locateFile: () => rdkitWasmUrl }).catch((error: unknown) => {
        if (rdkit === pending) rdkit = undefined;
        throw error;
    });
    rdkit = pending;
    return pending;
}

/** Drawing geometry is fixed; display size and palette are applied by the SVG boundary. */
export async function moleculeSvg(smiles: string, isCurrent: () => boolean): Promise<Option<string>> {
    if (!isCurrent()) return none;
    const cached = drawings.get(smiles);
    if (cached !== undefined) {
        drawings.delete(smiles); drawings.set(smiles, cached);
        return some(cached);
    }
    const rdkit = await module();
    if (!isCurrent()) return none;
    // Another request may have completed while all callers awaited the same module.
    const completed = drawings.get(smiles);
    if (completed !== undefined) return some(completed);
    const molecule = rdkit.get_mol(smiles) ?? rdkit.get_qmol(smiles);
    if (!molecule) throw new Error('SMILESが不正');
    let svg: string;
    try { svg = molecule.get_svg(480, 280); }
    finally { molecule.delete(); }
    const size = smiles.length + svg.length;
    if (size <= MAX_CHARACTERS) {
        while (drawings.size >= MAX_DRAWINGS || characters + size > MAX_CHARACTERS) {
            const oldest = drawings.entries().next().value;
            if (!oldest) break;
            drawings.delete(oldest[0]); characters -= oldest[0].length + oldest[1].length;
        }
        drawings.set(smiles, svg); characters += size;
    }
    return some(svg);
}
