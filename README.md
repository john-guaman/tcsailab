# TCS AI Lab

Sitio estático (GitHub Pages) con el material de las capacitaciones del AI Lab.
El repositorio es público, pero **todo el contenido está cifrado**: solo quien tenga una cuenta puede leerlo.

- `index.html`: sitio para participantes (login).
- `admin.html`: panel de facilitadores (login, edición, usuarios, publicación).
- `data/vault.json`: bóveda cifrada (contenido, usuarios y claves envueltas).
- `uploads/*.bin`: archivos e imágenes cifrados, con nombre aleatorio.

## Cómo está protegido

- Cada usuario tiene un par de claves RSA-OAEP (3072 bits). Su clave privada se guarda cifrada con una clave derivada de su contraseña (PBKDF2-SHA256, 1.000.000 de iteraciones).
- El contenido se cifra con AES-256-GCM. La clave de contenido se entrega envuelta con la clave pública de cada usuario.
- Los administradores tienen además una segunda clave que protege la bóveda de administración: usuarios, borradores (clases ocultas) y el token de GitHub.
- Cada archivo subido se cifra con su propia clave, que viaja dentro del contenido cifrado.
- Los nombres de usuario no aparecen: se guardan como hash.
- Un equipo "recordado" guarda solo la clave privada como `CryptoKey` **no extraíble** en IndexedDB (no la contraseña). No se puede copiar a otro equipo.
- Todo el cifrado ocurre en el navegador (WebCrypto). No hay servidor.

## Límites

- Quien conozca el nombre de usuario y la contraseña puede entrar desde cualquier equipo. Las contraseñas de los visualizadores son aleatorias de 16 caracteres; la del administrador debe ser una frase larga.
- La visibilidad por horario es de interfaz: un participante autenticado ya tiene descifrado todo el contenido publicado. Las clases con "Visible" desactivado sí quedan solo en la bóveda de administración.
- El tamaño y la cantidad de archivos son visibles, aunque no su contenido.
- Si se elimina a un usuario se rotan las claves y el contenido nuevo ya no le sirve, pero lo que ya hubiera descargado no se puede revocar.

## Uso del panel

1. Entrar a `admin.html` con el correo de administrador. En el primer ingreso se pide cambiar la clave temporal y pegar un token de GitHub (fine-grained, solo este repositorio, Contents: Read and write). El token se guarda cifrado en la bóveda.
2. Crear clases, recursos, programar visibilidad y revisar con **Vista previa**.
3. **Publicar** cifra y sube todo. El sitio se actualiza en cerca de un minuto.
4. **Usuarios y accesos** permite crear visualizadores y más administradores (correos `@tcs.com`).
5. En cada equipo del laboratorio: abrir el sitio, iniciar sesión con una cuenta de visualizador y dejar activo "Mantener la sesión en este equipo".
