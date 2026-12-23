import { describe, expect, it } from 'vitest'
import { PrivateDetails } from './private-details'

describe('contact details in a resume', () => {
  const text = [
    'Asha Rao, asha.rao@example.com | +91 98765 43210',
    'https://asha.dev, github.com/asha and www.asha.dev.',
    'Call (020) 7946 0958 or write to asha.rao@example.com',
  ].join('\n')

  it('are marks for the assistant, on the same lines', () => {
    expect(new PrivateDetails().hide(text).split('\n')).toEqual([
      'Asha Rao, [email 1] | [phone 5]',
      '[link 2], [link 3] and [link 4].',
      'Call [phone 6] or write to [email 1]',
    ])
  })

  it('come back in its answer', () => {
    const details = new PrivateDetails()
    const hidden = details.hide(text)
    expect(details.restore(hidden)).toBe(text)
    // An answer is restored again with every piece that arrives.
    expect(details.restore(details.restore('Mail [email') + ' 1] or [email 9]')).toBe(
      'Mail asha.rao@example.com or [email 9]',
    )
  })

  it('are not dates, numbers or names of tools', () => {
    const plain = [
      '01.2019 - 03.2022, 2018 - 2022 and 2022-01-15',
      'Node.js/Express, Socket.IO, ASP.NET/C#, CI/CD',
      'Served 1,200,000 users; cut costs by 35% in 2023',
      '[how many users?]',
    ].join('\n')
    expect(new PrivateDetails().hide(plain)).toBe(plain)
  })
})
