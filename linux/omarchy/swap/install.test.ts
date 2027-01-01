import { expect, test } from "bun:test"
import { checkSwaps } from "./install"

// Userbox /proc/swaps after both SSD areas were enabled.
const table = `Filename Type Size Used Priority
/dev/zram0 partition 8388604 8340212 100
/swap/overflow file 16777212 3748400 50
/dev/dm-2 partition 16777212 0 10
`

test("verify both SSD areas by device, usable size and priority", () => {
  checkSwaps(table, "/dev/dm-2", 4096)
  expect(() => checkSwaps(table, "/dev/dm-3", 4096)).toThrow("/dev/dm-3")
  expect(() => checkSwaps(table.replace(" 50\n", " 5\n"), "/dev/dm-2", 4096))
    .toThrow("priority 50")
  expect(() => checkSwaps(table.replace("16777212", "8388604"), "/dev/dm-2", 4096))
    .toThrow("/swap/overflow")
})
