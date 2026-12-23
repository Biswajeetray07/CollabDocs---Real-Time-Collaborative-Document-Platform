import { describe, expect, it } from 'vitest'
import { readOldResume } from './old-resume'

describe('an old resume pasted as text', () => {
  it('gives the name and contact details, and the rest to sort', () => {
    const experience = 'EXPERIENCE\nEngineer, Acme, Pune, 2022 - 2024\n- Built the API'
    const pasted = [
      'ASHA RAO',
      'Backend Engineer',
      'Email: asha.rao@example.com | Phone: +91 98765 43210 | Pune, India',
      'LinkedIn: linkedin.com/in/asharao | https://github.com/asharao/',
      '',
      experience,
    ].join('\r\n')
    expect(readOldResume(pasted)).toEqual({
      fullName: 'Asha Rao',
      headline: 'Backend Engineer',
      email: 'asha.rao@example.com',
      phone: '+91 98765 43210',
      city: 'Pune, India',
      links: ['linkedin.com/in/asharao', 'github.com/asharao'],
      text: experience,
    })
  })

  it('keeps what it does not know at the top', () => {
    const about = '5 years building apps that people in many countries use every day at home and at work'
    const pasted = `Resume\nAsha Rao - Mobile developer\nPune, Maharashtra, India\nasharao.dev\n${about}\n\nSkills:\nSwift`
    expect(readOldResume(pasted)).toEqual({
      fullName: 'Asha Rao',
      headline: 'Mobile developer',
      email: '',
      phone: '',
      city: 'Pune, Maharashtra, India',
      links: ['asharao.dev'],
      text: `${about}\nSkills:\nSwift`,
    })
  })

  it('finds an address at the end, and leaves a text without a top as it is', () => {
    const pasted = 'Work experience\nEngineer at Acme\n\nContact\nasha@example.com'
    expect(readOldResume(pasted)).toMatchObject({
      fullName: '',
      headline: '',
      email: 'asha@example.com',
      links: [],
      text: pasted,
    })
    expect(readOldResume('  ')).toMatchObject({ fullName: '', text: '' })
  })
})
