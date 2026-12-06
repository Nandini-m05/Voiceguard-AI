import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const target = process.env.VOICEGUARD_API_PROXY ?? 'http://127.0.0.1:8080'
const proxy = Object.fromEntries(['/api', '/ready', '/health'].map(path => [path, target]))

export default defineConfig({ plugins: [react()], server: { proxy }, preview: { proxy } })
