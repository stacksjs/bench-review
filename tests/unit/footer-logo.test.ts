import { renderView } from '@stacksjs/stx'
import { describe, expect, test } from 'bun:test'

/**
 * The footer shows the Bench Review logo twice: beside the tagline at the
 * top, and beside the copyright line at the bottom. Both are the same
 * near-black drawing on a transparent ground, turned white on the navy
 * footer with `brightness-0 invert`.
 *
 * The bottom one used to be the United States Courts logo under that same
 * filter. That logo is a navy box with white lettering, so the filter made
 * the box and its lettering one white block: a gray box with an eagle on
 * top. On the dev server it was also squashed, because StxImage gives the
 * resized copy it serves a width, and without `w-auto` the image kept that
 * width at its 40px height.
 */

const footer = await renderView('resources/components/Bench/BenchFooter.stx', {}, {
  componentsDir: 'resources/components',
  partialsDir: 'resources/components',
})
const images = footer.match(/<img\b[^>]*>/g) ?? []

describe('the footer logos', () => {
  test('both are the Bench Review logo, in the same white', () => {
    expect(images).toHaveLength(2)
    for (const img of images) {
      expect(img).toContain('src="/images/bench/logo.png"')
      expect(img).toMatch(/class="[^"]*\bbrightness-0 invert\b/)
    }
  })

  test('both keep their proportions when they are given a width', () => {
    for (const img of images)
      expect(img).toMatch(/class="[^"]*\bw-auto\b/)
  })

  test('the bottom one is decorative: the copyright line beside it names the site', () => {
    expect(images[1]).toContain('alt=""')
    expect(footer).toContain('Bench Review. All rights reserved.')
  })
})
