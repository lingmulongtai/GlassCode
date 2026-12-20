package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class TailscaleVpnMonitorTest {
  private fun ipBytes(address: String): ByteArray = InetAddress.getByName(address).address

  @Test
  fun identifiesTailscaleIpv6UlaPrefix() {
    assertTrue(isTailscaleIpv6Ula(ipBytes("fd7a:115c:a1e0::1")))
    assertTrue(isTailscaleIpv6Ula(ipBytes("fd7a:115c:a1e0:ab12::3456")))
    assertFalse(isTailscaleIpv6Ula(ipBytes("fd7a:115c:a1e1::1")))
    assertFalse(isTailscaleIpv6Ula(ipBytes("fe80::1")))
    assertFalse(isTailscaleIpv6Ula(ipBytes("100.64.0.1")))
    assertFalse(isTailscaleIpv6Ula(byteArrayOf(0xfd.toByte(), 0x7a, 0x11, 0x5c, 0xa1.toByte(), 0xe0.toByte())))
  }

  @Test
  fun identifiesCgnatIpv4Range() {
    assertTrue(isCgnatIpv4(ipBytes("100.64.0.1")))
    assertTrue(isCgnatIpv4(ipBytes("100.100.100.100")))
    assertTrue(isCgnatIpv4(ipBytes("100.127.255.254")))
    assertFalse(isCgnatIpv4(ipBytes("100.63.255.255")))
    assertFalse(isCgnatIpv4(ipBytes("100.128.0.0")))
    assertFalse(isCgnatIpv4(ipBytes("192.168.1.10")))
    assertFalse(isCgnatIpv4(ipBytes("fd7a:115c:a1e0::1")))
  }

  @Test
  fun identifiesTailscaleQuad100DnsServers() {
    assertTrue(isTailscaleDns(ipBytes("100.100.100.100")))
    assertTrue(isTailscaleDns(ipBytes("fd7a:115c:a1e0::53")))
    assertFalse(isTailscaleDns(ipBytes("100.100.100.101")))
    assertFalse(isTailscaleDns(ipBytes("fd7a:115c:a1e0::54")))
    assertFalse(isTailscaleDns(ipBytes("fd7a:115c:a1e0:1::53")))
    assertFalse(isTailscaleDns(ipBytes("8.8.8.8")))
  }

  @Test
  fun classifiesTailscaleVsOtherVpnLinks() {
    assertTrue(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("fd7a:115c:a1e0::42")),
        dnsServers = emptyList(),
        domains = null,
        tailscaleInstalled = false,
      ),
    )

    assertTrue(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("10.0.0.2")),
        dnsServers = listOf(ipBytes("100.100.100.100")),
        domains = null,
        tailscaleInstalled = false,
      ),
    )

    assertTrue(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("10.0.0.2")),
        dnsServers = listOf(ipBytes("fd7a:115c:a1e0::53")),
        domains = null,
        tailscaleInstalled = false,
      ),
    )

    assertTrue(
      isTailscaleLink(
        linkAddresses = emptyList(),
        dnsServers = emptyList(),
        domains = "corp.local tail1a2b.ts.net.",
        tailscaleInstalled = false,
      ),
    )
    assertTrue(
      isTailscaleLink(
        linkAddresses = emptyList(),
        dnsServers = emptyList(),
        domains = "TS.NET",
        tailscaleInstalled = false,
      ),
    )
    assertFalse(
      isTailscaleLink(
        linkAddresses = emptyList(),
        dnsServers = emptyList(),
        domains = "notts.net example.com",
        tailscaleInstalled = true,
      ),
    )

    assertTrue(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("100.88.12.34")),
        dnsServers = listOf(ipBytes("1.1.1.1")),
        domains = null,
        tailscaleInstalled = true,
      ),
    )
    assertFalse(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("100.88.12.34")),
        dnsServers = listOf(ipBytes("1.1.1.1")),
        domains = null,
        tailscaleInstalled = false,
      ),
    )

    // WireGuard / corporate OpenVPN should never be misclassified as Tailscale.
    assertFalse(
      isTailscaleLink(
        linkAddresses = listOf(ipBytes("10.8.0.2"), ipBytes("fc00::2")),
        dnsServers = listOf(ipBytes("1.1.1.1")),
        domains = "corp.internal",
        tailscaleInstalled = true,
      ),
    )
  }

  @Test
  fun serializesStatusToExpectedMapKeys() {
    val status = TailscaleVpnStatus(
      installed = true,
      vpnActive = true,
      tailscaleActive = false,
      otherVpnActive = true,
    )
    assertEquals(
      mapOf(
        "installed" to true,
        "vpnActive" to true,
        "tailscaleActive" to false,
        "otherVpnActive" to true,
      ),
      status.toMap(),
    )
  }
}
