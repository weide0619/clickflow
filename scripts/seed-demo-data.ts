import path from 'node:path';
import { parseFormWorkbook, writeFormInputWorkbook } from '../src/engine/excel';

const customers = [
  'Acme Manufacturing',
  'Blue Harbor Logistics',
  'Cedar Valley Electric',
  'Delta Process Systems',
  'Eastgate Facilities',
  'Fairmont Robotics',
  'Granite Peak Utilities',
  'Harbor Point Shipyard',
  'Ironwood Fabrication',
  'Juniper Labs',
  'Keystone Pumps',
  'Lakeside Cold Storage',
  'Meridian Controls',
  'Northstar Calibration',
  'Oakridge Packaging',
  'Pacific Valve Works',
  'Quarry Ridge Mining',
  'Redwood Data Centers',
  'Summit Field Services',
  'Tidewater Chemicals',
];

const notes = [
  'Monthly service retainer — November',
  'Emergency callout, night shift',
  'Calibration and certificate package',
  'Spare parts replenishment',
  'Preventive maintenance visit',
  'Project variation order #14',
  'Site survey and reporting',
  'Commissioning support, 2 technicians',
];

async function main() {
  const rows = Array.from({ length: 30 }, (_, index) => {
    const n = index + 1;
    const amount = (320 + ((n * 137) % 4800) + (n % 4) * 0.25).toFixed(2);
    return {
      businessKey: `ORD-2026-${String(n).padStart(4, '0')}`,
      customerName: customers[index % customers.length]!,
      amount,
      notes: notes[index % notes.length]!,
    };
  });
  const target = path.join(process.cwd(), 'demo-data', 'form_batch_30rows.xlsx');
  await writeFormInputWorkbook(target, rows);
  const parsed = await parseFormWorkbook(target);
  console.log(`[seed-demo-data] wrote ${target} (${parsed.length} validated rows, ${parsed[0]?.businessKey} … ${parsed[parsed.length - 1]?.businessKey})`);
}

void main();
