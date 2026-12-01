# Geofency

La presencia en Gladys por las zonas de la app iOS **Geofency** (y de **Locative**, que envía el mismo tipo de
webhook): cuando su iPhone entra en una zona o sale de ella, la app llama a Gladys, que sabe al instante quién está en
casa, en qué zona y desde cuándo. Ningún servicio en la nube en medio: el teléfono habla con su Gladys.

> Desarrollada sin el hardware: sus comentarios son bienvenidos. Los webhooks de Geofency y Locative se han reproducido
> en sus formatos exactos (JSON y formulario), no enviados por un iPhone real. Cuéntenos qué tal en
> [GitHub](https://github.com/guim31/gladys-geofency/issues).

## Lo que necesita

- Gladys Assistant 5.2.0 o posterior.
- Un iPhone con [Geofency](https://www.geofency.com/) (app de pago) o Locative, y sus zonas configuradas en la app.
- Fuera de casa: Gladys Plus (su URL de webhook), o una VPN hacia su red.

## Para empezar

### 1. Instalar la integración

En Gladys: **Integraciones → Instalar desde GitHub**, dirección `https://github.com/guim31/gladys-geofency`.

### 2. Elegir un token

En la configuración de la integración, introduzca un **token secreto** de al menos 8 caracteres (letras y cifras). La
dirección local rechaza toda petición sin él.

### 3. Configurar la app

La pantalla de configuración muestra la dirección que hay que introducir, por ejemplo
`http://192.168.1.10:49200/mi-token-secreto`.

- **Geofency**: abra una zona → **Webhook**, introduzca la dirección para **Entry** y **Exit**, método **POST**, formato
  **JSON** (el formulario también funciona). Repita para cada zona, o use los mismos ajustes para todas.
- **Locative**: **Ajustes** → ajustes HTTP globales, la dirección para los dos disparadores, método **POST**. El botón
  **Send test request** de Locative recibe la respuesta `OK: test received`.

Añada `?person=Alice` al final de la dirección para nombrar el teléfono (`…/mi-token-secreto?person=Alice`). El token
también puede enviarse como contraseña de la autenticación HTTP de la app.

**Fuera de casa** el teléfono ya no está en su Wi-Fi y no llega a la dirección local. Dos soluciones:

- **Gladys Plus**: utilice la URL del webhook que aparece al final de la pantalla de configuración («Geofency y Locative
  desde cualquier lugar»), sin token: la propia URL es el secreto. Recomendado.
- **VPN** (WireGuard, Tailscale…) en el teléfono, con la dirección local.

No abra el puerto de la integración en su router: cualquiera podría probar tokens.

### 4. Añadir el teléfono

Haga que el teléfono entre en una zona o salga de ella (o envíe un evento de prueba desde la app): aparece en
**Descubrimiento**. Añádalo y póngale el nombre que quiera.

## Configuración

| Ajuste                         | Función                                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------------- |
| Token secreto                  | Exigido por la dirección local (ruta, parámetro `token` o contraseña HTTP).                    |
| Zonas «casa»                   | Nombres de las zonas que significan «en casa», separados por comas; sin mayúsculas ni acentos. |
| Casa Gladys                    | La casa usada para la distancia; vacío: la primera ubicada.                                    |
| Compartir coordenadas          | Desactivado por defecto: solo la distancia sale de la integración. Activado: enlaces de mapa.  |
| Idioma de los nombres y textos | Idioma de los nombres de funciones y de los textos producidos (francés por defecto).           |

La acción **Olvidar los teléfonos no añadidos** quita del Descubrimiento los teléfonos nunca añadidos.

## Los dispositivos

Un dispositivo por teléfono (el identificador de dispositivo de la app). Sus funciones:

- **En casa**: 1 mientras el teléfono está en una zona «casa», 0 si no.
- **Presencia**: una señal «visto en casa» cada 5 minutos mientras está en casa, para la acción de escena «Comprobar la
  presencia de un usuario» de Gladys.
- **Zona actual**: la última zona en la que entró sin haber salido, o «Fuera de zona».
- **Último evento de zona**: por ejemplo «Entrada en Oficina, 30/11 12:40».
- **Distancia de casa (última zona)**: en km, desde la posición enviada con el último evento (la del teléfono cuando
  Geofency la envía, si no el centro de la zona). Solo con una casa Gladys ubicada.

Las zonas pueden superponerse: el teléfono sigue en casa mientras una de sus zonas sea una zona «casa». Los iBeacons de
Geofency cuentan como zonas. Cuando una app reenvía un webhook, el evento repetido se ignora. Una entrada en una zona en la que el teléfono ya está significa que iOS perdió su salida: cuenta como una nueva entrada (y una nueva llegada para una zona «casa»). El primer evento de un teléfono nuevo en una zona «casa» también es una llegada.

## Panel

El widget **Teléfonos y zonas** muestra cada teléfono añadido a Gladys con su zona como insignia (verde en casa, azul en
otra zona, gris fuera de zona) y desde cuándo. Al pulsar un teléfono se ve su último evento, su distancia y un enlace al
mapa si comparte las coordenadas.

## Escenas

### Disparadores

- **Un teléfono llega a casa**: el teléfono entra en una zona «casa» tras una ausencia.
- **Un teléfono sale de casa**: el teléfono sale de su última zona «casa».
- **Un teléfono entra en una zona**: cualquiera, o la que usted escriba (nombre exacto, como en la app).
- **Un teléfono sale de una zona**: lo mismo, a la salida.

Cada uno puede limitarse a un teléfono y pasa su nombre y la hora a las acciones (y la zona en los dos últimos).

### Acción

**Saber dónde está un teléfono** devuelve una frase como «Alice está en Oficina desde 14:05», si el teléfono está en
casa, la zona actual, desde cuándo, la hora del último evento, la distancia y el enlace al mapa (si se comparte).

### Ideas de escenas

- Llegada de la última persona: calefacción en confort y luces encendidas.
- Todos se han ido: «Comprobar la presencia de un usuario» con la función Presencia, luego armar la alarma.
- Salida de la oficina: enviar «Voy para allá» con la frase de la acción.

## Solución de problemas

- **Nada en Descubrimiento**: compruebe la dirección en la app y el token; los registros de la integración cuentan las
  peticiones rechazadas. Abrir la dirección en un navegador responde «Not a Geofency or Locative zone event»: el
  receptor es accesible.
- **401 Unauthorized**: token incorrecto, o token de menos de 8 caracteres.
- **Funciona en casa, no fuera**: normal sin Gladys Plus ni VPN, vea el paso 3.
- **No está en casa estando en la zona**: el nombre de la zona debe figurar en «Zonas «casa»».

## Límites

- La app decide cuándo envía: iOS puede retrasar un evento de zona unos minutos.
- Sin rastro GPS, solo entradas y salidas de zona. Las coordenadas se quedan en memoria, nunca en el disco.
- 20 teléfonos como máximo.
- Créditos: formatos comprobados con las integraciones de Home Assistant `geofency` y `locative` (Apache 2.0). Sin
  relación con Geofency ni Locative.
