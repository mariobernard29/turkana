# @turkana/core

Lo que comparten las tres caras del sistema: la tienda en línea en Vercel, la caja
del iPad y el punto de venta de escritorio (Electron).

Aquí **sólo** entra código que funciona en los tres sitios: cálculos, maquetación de
tickets, catálogos de métodos de pago, fechas del día de negocio. Nada que importe
`next/*`, nada que lea `process.env`, nada que cree un cliente de Supabase. Las
funciones que necesitan base de datos reciben el cliente como primer argumento (`db`),
para que cada aplicación le pase el suyo.

Se consume en código fuente, sin paso de compilación: Next lo transpila con
`transpilePackages` y Vite lo toma directo.
