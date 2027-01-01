# Privacy policy

**[Español](#español)** · Last updated: 31 December 2026

Komaglot has no accounts, ads or analytics. Its developer does not receive any data from you.

## What it reads

The extension can run on every site because comics can be on any site. It only reads a page's text and images when you turn translation on, or on sites you marked as "Always on this site".

Images are read on your computer. To do that, the extension downloads them again from the site that hosts them, using your session on that site if it is required. If a site does not allow it and the option is on, it takes a screenshot of the visible part of the tab. Images and screenshots are not saved.

Files you open in "Translate a file" are read on your computer too, and translated in the same way as a web page. The extension does not keep them; the translated PDF is saved only when you ask for it.

## What leaves your computer

| When | What is sent | Where |
| --- | --- | --- |
| You use Chrome's translator | Nothing. The text is translated on your computer; Chrome downloads the language packs from Google. | – |
| You use the included translator (browsers without their own) | Nothing. The text is translated on your computer. | – |
| You use your own model | The text to translate, your key if you set one, and, if you turned that option on, cut-outs of the bubbles that could not be read well | The address you set |
| A reading model is needed for the first time | A normal download request, which includes your IP address | Hugging Face |
| The included translator is needed for the first time | A normal download request, which includes your IP address and shows which languages you are downloading | Mozilla's public storage, hosted by Google Cloud |

If the address you set belongs to an outside service, that service's privacy policy applies to what it receives.

## What it stores

- **In your browser's synced settings:** your languages, the screenshot option and the list of sites where translation is always on. If you have browser sync turned on, your browser copies them to your account.
- **Only on this computer:** the address, name and key of your model, and the downloaded reading and translation models. The key is stored unencrypted in the browser profile; web pages cannot read it.
- **Only in memory:** recent translations, to avoid repeating them. They are lost when the engine closes.

Uninstalling the extension deletes what it stored in the browser.

## Permissions

| Permission | Why |
| --- | --- |
| Access to all sites | Translate the page you are reading, download its images and connect to your model |
| `declarativeNetRequestWithHostAccess` | Some servers only deliver images if the request says which page it comes from |
| `offscreen` | Run the reading and translation models |
| `storage` | Save your settings |
| `contextMenus` | The right-click option on images |

Questions or problems: open an issue in this repository.

---

# Español

Última actualización: 31 de diciembre de 2026

Komaglot no tiene cuentas, anuncios ni estadísticas de uso. Quien lo desarrolla no recibe ningún dato tuyo.

## Qué lee

La extensión puede funcionar en todos los sitios porque los cómics pueden estar en cualquiera. Solo lee el texto y las imágenes de una página cuando activas la traducción, o en los sitios que marcaste con «Siempre en este sitio».

Las imágenes se leen en tu equipo. Para eso, la extensión las vuelve a descargar del sitio que las aloja, usando tu sesión en ese sitio si hace falta. Si un sitio no lo permite y la opción está activada, hace una captura de la parte visible de la pestaña. Las imágenes y las capturas no se guardan.

Los archivos que abres en «Traducir un archivo» también se leen en tu equipo, y se traducen igual que una página web. La extensión no los conserva; el PDF traducido se guarda solo cuando lo pides.

## Qué sale de tu equipo

| Cuándo | Qué se envía | A dónde |
| --- | --- | --- |
| Usas el traductor de Chrome | Nada. El texto se traduce en tu equipo; Chrome descarga de Google los paquetes de idiomas. | – |
| Usas el traductor incluido (navegadores que no traen uno) | Nada. El texto se traduce en tu equipo. | – |
| Usas un modelo propio | El texto por traducir, tu clave si pusiste una, y, si activaste esa opción, recortes de los globos que no se leyeron bien | A la dirección que configures |
| Hace falta un modelo de lectura por primera vez | Un pedido de descarga normal, que incluye tu dirección IP | Hugging Face |
| Hace falta el traductor incluido por primera vez | Un pedido de descarga normal, que incluye tu dirección IP y muestra qué idiomas descargas | Al depósito público de Mozilla, alojado en Google Cloud |

Si la dirección que configuras es de un servicio externo, a lo que recibe se le aplica la política de privacidad de ese servicio.

## Qué guarda

- **En los ajustes sincronizados del navegador:** tus idiomas, la opción de capturas y la lista de sitios donde siempre se traduce. Si tienes activada la sincronización, el navegador los copia a tu cuenta.
- **Solo en este equipo:** la dirección, el nombre y la clave de tu modelo, y los modelos de lectura y traducción descargados. La clave se guarda sin cifrar en el perfil del navegador; las páginas web no pueden leerla.
- **Solo en memoria:** las traducciones recientes, para no repetirlas. Se pierden al cerrarse el motor.

Al desinstalar la extensión se borra lo que guardó en el navegador.

## Permisos

| Permiso | Para qué |
| --- | --- |
| Acceso a todos los sitios | Traducir la página que lees, descargar sus imágenes y conectarse a tu modelo |
| `declarativeNetRequestWithHostAccess` | Algunos servidores solo entregan las imágenes si el pedido dice de qué página viene |
| `offscreen` | Ejecutar los modelos de lectura y traducción |
| `storage` | Guardar tus ajustes |
| `contextMenus` | La opción del clic derecho en las imágenes |

Dudas o problemas: abre un issue en este repositorio.
