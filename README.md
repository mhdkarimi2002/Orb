# Request Lab

Request Lab is a browser-based educational network simulator. The first development slice covers editable topology, modeled protocol exchanges and a virtual client that can load a configured website.

## Run locally

Use Node.js 22.12+ on the 22.x line, or Node.js 24+.

```sh
npm ci
npm run dev
npm test
npm run build
```

Open the URL Vite prints. The production build is in `dist/`. The lab runs without a backend, and simulated addresses never become host network requests. Projects autosave in local storage and can be exported as versioned JSON.

To run the Chromium end-to-end tests, use `npx playwright install chromium` and `npm run test:e2e`. Set `REQUEST_LAB_CHROMIUM` to an installed Chromium executable to use that binary.

## Run with Docker

From the project directory, build and run the production image.

```sh
docker build -t request-lab .
docker run --rm -p 127.0.0.1:8080:80 request-lab
```

Open [http://localhost:8080](http://localhost:8080). Press Ctrl+C to stop the container. Projects are saved in your browser for that URL.

## Try the home network lab

Choose **Home network · digikala.com** under **Example labs**. With **Home PC** selected in the virtual **Browser**, type `digikala.com` and press Enter. The simulator defaults bare hostnames to HTTPS and loads a demo storefront with a synthetic catalog.

The network path goes from the PC through the LAN switch, home router, and provider router to a services switch. The simulated DNS resolver and storefront proxy are attached to the services switch. The proxy terminates HTTPS and forwards requests over HTTP to the storefront server on a separate backend link. Open **Events** and select the cable between the routers as the capture point to compare the DNS query, TCP handshake, TLS exchange, and encrypted application traffic. The example is editable and operates entirely in the simulator. The **Events** panel shows the packet-level timeline and lets you filter by capture point or request. While the simulation runs, the topology highlights the devices, ports, and cables involved in playback. Select an event to pause and inspect its exact parts, or select **View cause** to highlight the preceding event.

Set **Speed** to **Super slow** to play one event per second. The topology shows the current event beside its device or cable and clears the label when playback moves on.

## Inspect TLS termination

Load `digikala.com` in the home network example. In **Events**, select a **Relay upstream response** event to see the client and upstream connections under the same action. Compare the cable from **Services switch** to **Storefront proxy** with **Storefront proxy** to **Storefront server**. The first carries encrypted TLS application data. The second shows plaintext HTTP requests and responses with the original Host. [HTTP gateways](https://www.rfc-editor.org/rfc/rfc9110#section-3.7)

The storefront uses NGINX with an editable TLS listener and one configured HTTP upstream. A refused upstream connection produces **502 Bad Gateway**. An upstream timeout produces **504 Gateway Timeout**.

## Follow a full web request

Choose **Full web request · lifewebco.com** under **Example labs**, type `lifewebco.com` in the virtual browser, and select **Go**. The simulation traces address parsing, DNS, Ethernet switching, ARP, IPv4 routing, TCP, TLS at NGINX, and HAProxy's backend selection. The browser then fetches the stylesheet, image, and JSON data as separate requests, processes each response, and renders the page.

Open **Events** and select **First** if the timeline spans several pages. Select an event to inspect its fields and highlight the devices and cable it used. **View cause** follows the event that led to it.

## Compare HTTP and HTTPS

Under **Example labs**, choose **Routed HTTP website**, then select **Go** to open `http://station.lab/`. Both routed labs load the same Field Station page through the same arrangement of devices. In **Events**, set **Capture point** to the cable between **Edge router** and **Website** to see the TCP handshake and the plaintext HTTP request.

Select **Reset**, load **Routed HTTPS website**, and open the prefilled `https://station.lab/`. On the same cable, look for **ClientHello** and **Encrypted application data** after the TCP handshake.

## Add NGINX and HAProxy

Choose **lifewebco.com · NGINX + HAProxy** under **Example labs** and select **Go**. The simulated DNS resolver sends the workstation to NGINX, which terminates HTTPS and forwards the request over HTTP to HAProxy. HAProxy alternates requests between Backend A and Backend B. The page title identifies the server that answered. In **Events**, compare **LAN switch ↔ NGINX** with **NGINX ↔ HAProxy** to see encrypted client traffic and plaintext upstream traffic on separate cables.

Choose **HAProxy load balancing** under **Example labs** and select **Go** three times. The prefilled address stays the same while the page shows **Backend A**, **Backend B**, then **Backend A**. In **Events**, select a **Select backend** event to highlight HAProxy and see the selected backend's address.

Add **NGINX** from **Devices** for a reverse proxy with one HTTP upstream. Configure its address and port, then point the virtual browser at the NGINX listener. By default NGINX sets the upstream `Host` header from the upstream address and closes the upstream connection after each response. The configuration panel lets you preserve the original `Host` and enable upstream connection reuse separately. Saved generic proxies open as NGINX with both options enabled to preserve their existing behavior. [NGINX proxy module](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)

Add **HAProxy** for weighted round-robin HTTP load balancing. Configure each backend's address, port, and weight. Weight zero removes a backend from rotation. HAProxy retries connection failures before forwarding the HTTP request and can try another backend on its final retry. It returns **503 Service Unavailable** when it cannot connect to a backend after the configured attempts. The **Events** timeline includes backend selections and retries. [HAProxy configuration manual](https://docs.haproxy.org/3.0/configuration.html)

Both components can terminate modeled HTTPS on a configured listener and forward over HTTP. To use them together, set the NGINX upstream to HAProxy's HTTP listener and connect HAProxy to its backend network.

## Build a direct HTTP lab

1. Add a **Client** and a **Web server** to the empty topology.
2. Set the client’s `eth0` to `10.0.0.2/24` and the server’s `eth0` to `10.0.0.20/24`. Leave each field or press Enter to apply it.
3. In the server settings, select **Add a home page**. New web servers listen on port 80 by default.
4. Drag from the left or right handle of one interface to either handle of the other. The cable keeps the sides you choose. **Connect interfaces** in the configuration panel chooses facing sides automatically.
5. In **Browser**, enter `http://10.0.0.20/` and select **Go**. Open **Events** to inspect ARP, TCP and HTTP, or select the cable and capture its wire events.
6. Select **Reset**, disconnect the cable and repeat. The trace shows the failed Ethernet transmission and timeout.

The **Routed HTTPS website** example uses DNS, a switch and a router. Compare the MAC addresses and TTL values on either side of the router. Remove the trusted issuer on the workstation and run again to observe TLS verification fail before an HTTP request reaches the server. Select a row in the resource waterfall to filter events to that request.

In the **Authentication and roles** example, use the **Requests** tab. An empty credential produces 401. The configured `demo-viewer` credential produces 403 and `demo-operator` produces 200. These are synthetic inputs for the lab.

## Configure a routed website

On the DNS server, open **DNS records** and add a hostname, IPv4 address, and TTL. On the web server, open **Listeners** and add an HTTPS listener with a certificate issuer and name. The client must use that DNS server and trust the configured issuer.

Under **Endpoints**, add a **Page** at `/` and a **JSON API** endpoint at `/api/readings`. Add an **API data** resource with the URL `/api/readings` to the page. Navigate to the site's HTTPS URL to see the JSON response in the preview and both requests in the waterfall.

## Add a stylesheet and an image

Create a **Stylesheet** endpoint at `/styles.css` and an **Image** endpoint at `/station.png`. For the image, select a bundled raster asset in the endpoint editor. Add both endpoints as resources in the page editor. The virtual browser requests them through the topology before applying the styles and showing the selected image.

Stylesheet selectors are limited to `body`, `h1` (the preview title), `p`, and `img`. Supported properties are `color`, `background-color`, `font-size`, `font-weight`, `text-align`, and `border-radius`, with bounded values. Try `body { background-color: #edf6f6; } h1 { font-size: 30px; } img { border-radius: 8px; }`.

The image response carries the ID of an approved bundled PNG. A missing resource, unsupported stylesheet, or unknown image ID appears as a failure in the resource waterfall while the rest of the page remains visible.

## Check reachability with Ping

Open **Ping**, select a source client, and enter a simulated hostname or IPv4 address. The result shows a simulated round-trip time for each reply. Select **Probe** in a results row to inspect that probe's ARP, IPv4, and ICMP events.

In the **Routed HTTPS website** example, ping `station.lab` to see DNS resolution and echo traffic. Set **Initial TTL** to 1 to see the router return ICMP Time Exceeded. Reset the simulation, disconnect the router's cable to the website, and retry with TTL 64 to observe a timeout.

Probes run sequentially at intervals of at least one simulated second. The timeout covers both directions of each probe, including ARP and excluding DNS. Routers return modeled ICMP errors for echo requests they cannot forward when they have a route back to the sender.

## Copy the equivalent Linux command

**Ping** shows an iputils command such as `ping -4 -c 4 -W 1 -t 64 digikala.com`. It reflects the count, timeout in seconds, and initial TTL. Linux applies its own response timeout behavior. [iputils ping manual](https://github.com/iputils/iputils/blob/master/doc/ping.xml)

**DNS** shows a command such as `dig @172.20.30.53 www.digikala.com. CNAME` using the selected client's resolver and query type. Use a resolver address reachable from the Linux machine where you run the command. The simulator displays and copies commands without running them. [BIND dig manual](https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility)

## Inspect DNS aliases and cache expiry

Load **Routed HTTPS website**, select **LAN resolver**, and add a **CNAME** record for `www.station.lab` pointing to `station.lab` with a TTL of 2 seconds. In the **DNS** tab, choose **A** and look up `www.station.lab`. The table shows both the alias and the address. Select **Inspect lookup** to see how the resolver followed the CNAME and what it sent back over UDP.

Run the lookup again to see **Client cache**. Set **Simulated seconds** to 2, select **Advance time**, and look up the name again. The trace records the expiry and a new UDP query. A direct **CNAME** lookup returns just the configured alias target.

The resolver follows aliases within its configured records. The client caches an A answer chain up to its shortest TTL, skips zero-TTL answers, and uses up to 5 simulated seconds for NXDOMAIN answers. A loop or conflicting records produces SERVFAIL. An alias pointing to a missing name produces NXDOMAIN and identifies the missing target.

## Compare HTTP connection reuse

Load **Routed HTTPS website** with **Reuse connection** enabled. In the resource waterfall, the document opens connection #1 and the stylesheet, API request, and image reuse it. Select a resource to inspect its own request and timing in **Events**.

Select **Reset**, turn off **Reuse connection**, and load the page again to see separate handshakes and closes. To make the server end a connection, edit an endpoint and enable **Close connection after response** under **Response options**. To observe idle expiry, advance 30 simulated seconds in **DNS** before sending another request.

Connections are isolated by client, origin, HTTP Host, and resolved endpoints. An idle connection expires after 30 simulated seconds. Expiry is represented as a runtime timer. Explicit HTTP closes model the TCP FIN exchange. The engine serves requests sequentially and measures each waterfall entry through response delivery.

## Test forms and redirects

In **Routed HTTPS website**, submit a note to inspect a POST form request or select **Refresh readings** to fetch JSON without leaving the page. A page endpoint can declare one form and one API fetch button in the endpoint editor.

GET forms put their encoded fields in the request URL. POST forms send `application/x-www-form-urlencoded` data. A POST followed by 301, 302, or 303 becomes a GET with an empty body. A 303 converts other methods to GET except HEAD. A 307 or 308 preserves the method and body. Each request appears as a separate row in the waterfall. Redirect loops and longer chains stop with the attempted requests still visible. [HTML form submission](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm), [HTTP redirection](https://www.rfc-editor.org/rfc/rfc9110#section-15.4)

Use **Browser request options** to enter a synthetic credential for a single manual navigation. The browser drops it when a redirect crosses an origin boundary. A change of scheme, hostname, or port crosses that boundary in the model.

## Modeling boundaries

- Ethernet includes switch learning and flooding, ARP and per-link propagation. IPv4 uses connected and static routes, longest-prefix selection and TTL. Switched loops are rejected. The DNS service answers configured A and CNAME records over modeled UDP.
- TCP uses a modeled handshake, closed-port reset, HTTP messages and a normal close. TLS uses an educational handshake with configured issuer trust and exact hostname verification. HTTPS application data is visible in endpoint events and represented as encrypted data in link captures.
- The virtual browser renders validated page JSON, follows links and forms, and fetches declared resources through the same engine as the request builder. Successful JSON data appears in the preview. Supported CSS and bundled raster images appear alongside the JSON data. Script resources appear in the waterfall without executing.
- This is an initial implementation of [the specification](spec.md). Remaining M1 work includes richer browser resource handling and broader acceptance coverage.

Protocol and URL references include [ARP](https://www.rfc-editor.org/rfc/rfc826), [IPv4](https://www.rfc-editor.org/rfc/rfc791), [ICMP](https://www.rfc-editor.org/rfc/rfc792), [IPv4 routers](https://www.rfc-editor.org/rfc/rfc1812), [DNS aliases](https://www.rfc-editor.org/rfc/rfc1034), [DNS messages](https://www.rfc-editor.org/rfc/rfc1035), [DNS negative caching](https://www.rfc-editor.org/rfc/rfc2308), [TCP](https://www.rfc-editor.org/rfc/rfc9293), [TLS 1.3](https://www.rfc-editor.org/rfc/rfc9846), [TLS service identity](https://www.rfc-editor.org/rfc/rfc9525), [HTTP/1.1](https://www.rfc-editor.org/rfc/rfc9112) and the [URL Standard](https://url.spec.whatwg.org/).
