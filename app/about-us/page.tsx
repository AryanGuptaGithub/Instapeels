"use client"

import React from "react"
import { Sparkles, Award, Shield, Heart, Users, Microscope, Globe, Target } from "lucide-react"

const values = [
  {
    icon: Microscope,
    title: "Scientific Excellence",
    description: "Formulated with pharmaceutical-grade ingredients following international guidelines and safety standards"
  },
  {
    icon: Shield,
    title: "Safety First",
    description: "Every product undergoes rigorous testing to ensure safe home use without compromising on professional results"
  },
  {
    icon: Heart,
    title: "Customer-Centric",
    description: "Your skin health and satisfaction drive everything we do, from formulation to customer support"
  },
  {
    icon: Award,
    title: "Quality Assured",
    description: "Made in India with pride, adhering to the highest quality control standards in cosmetic manufacturing"
  }
]

const milestones = [
  {
    year: "Founded",
    title: "A Revolutionary Vision",
    description: "Instapeel was founded with a mission to democratize professional skincare by bringing clinical-grade chemical peels to homes across India for the first time."
  },
  {
    year: "Innovation",
    title: "Breaking Barriers",
    description: "We pioneered the development of safe, effective home-use chemical peel formulations that previously required professional administration."
  },
  {
    year: "Expansion",
    title: "Growing Reach",
    description: "From Mumbai to pan-India, Instapeel now serves thousands of customers seeking professional skincare results at home."
  },
  {
    year: "Today",
    title: "Leading the Market",
    description: "India's first and most trusted brand for home-use chemical peels, helping people achieve radiant, healthy skin with confidence."
  }
]

const features = [
  {
    icon: Globe,
    title: "International Standards",
    description: "Formulations that meet global cosmetic guidelines"
  },
  {
    icon: Users,
    title: "Expert Guidance",
    description: "Professional support for your skincare journey"
  },
  {
    icon: Target,
    title: "Targeted Solutions",
    description: "Specialized products for every skin concern"
  },
  {
    icon: Sparkles,
    title: "Proven Results",
    description: "Visible improvements in skin texture and tone"
  }
]

export default function AboutUs() {
  return (
    <section className="bg-gradient-to-b from-white to-neutral-50">
      {/* Hero Section */}
      <div className="relative overflow-hidden bg-gradient-to-br from-neutral-900 via-neutral-800 to-neutral-900 py-24 px-6">
        <div className="absolute inset-0 opacity-10">
          <div className="absolute top-20 left-10 w-96 h-96 bg-[#B18D0C] rounded-full blur-3xl"></div>
          <div className="absolute bottom-20 right-10 w-96 h-96 bg-[#B18D0C] rounded-full blur-3xl"></div>
        </div>
        
        <div className="max-w-5xl mx-auto text-center relative z-10">
          <div className="inline-block bg-[#B18D0C]/20 px-6 py-2 rounded-full text-[#B18D0C] font-semibold mb-6">
            India's First Home-Use Chemical Peels
          </div>
          <h1 className="text-5xl md:text-7xl font-bold text-white mb-6 tracking-tight">
            Redefining <span className="text-[#B18D0C]">Skincare</span>
          </h1>
          <p className="text-neutral-300 text-xl md:text-2xl max-w-3xl mx-auto leading-relaxed">
            Bringing professional-grade chemical peel treatments from clinical settings to the comfort and privacy of your home
          </p>
        </div>
      </div>

      {/* Mission Statement */}
      <div className="max-w-6xl mx-auto px-6 -mt-16 relative z-10 mb-24">
        <div className="bg-white rounded-3xl shadow-2xl p-8 md:p-12 border border-neutral-100">
          <div className="flex items-center justify-center gap-4 mb-6">
            <div className="bg-[#B18D0C]/10 p-4 rounded-2xl">
              <Sparkles className="w-10 h-10 text-[#B18D0C]" />
            </div>
            <h2 className="text-3xl md:text-4xl font-bold text-neutral-900">Our Mission</h2>
          </div>
          <p className="text-neutral-700 text-lg md:text-xl leading-relaxed text-center max-w-4xl mx-auto">
            Instapeel was founded to produce innovative cosmetic products that can be used safely at home. We make professional-grade chemical peels that adhere to international guidelines, providing the first home-use chemical peel solutions in India. Our goal is to empower individuals to achieve clinical-quality skincare results without the need for expensive salon visits.
          </p>
        </div>
      </div>

      {/* Story Section */}
      <div className="max-w-7xl mx-auto px-6 py-16 mb-24">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <h2 className="text-4xl md:text-5xl font-bold text-neutral-900 mb-6">
              The Instapeel <span className="text-[#B18D0C]">Story</span>
            </h2>
            <div className="space-y-6 text-neutral-700 text-lg leading-relaxed">
              <p>
                The journey of Instapeel began with a simple yet powerful question: Why should professional-quality chemical peels be limited to expensive dermatology clinics?
              </p>
              <p>
                Our founders, a team of dermatologists and cosmetic scientists, recognized that with the right formulation and proper guidance, chemical peels could be safely and effectively administered at home. This insight led to years of research and development.
              </p>
              <p>
                Today, Instapeel stands as a testament to innovation in skincare. We've successfully created a range of chemical peel products that maintain the efficacy of professional treatments while ensuring safety for home use. Our formulations follow strict international guidelines and undergo rigorous testing.
              </p>
              <p className="font-semibold text-neutral-900">
                We're not just selling products – we're pioneering a new era of accessible, professional skincare in India.
              </p>
            </div>
          </div>
          <div className="relative w-full max-w-3xl mx-auto">
  <div className="aspect-[4/3] rounded-3xl bg-gradient-to-br from-[#B18D0C]/20 to-neutral-100 flex items-center justify-center overflow-hidden shadow-2xl">
    <img
      src="/aboutus.png"
      alt="Instapeel Laboratory"
      className="w-full h-full object-cover"
    />
    {/* Add rounded-3xl here to clip overlay */}
    <div className="absolute inset-0 rounded-3xl bg-gradient-to-t from-neutral-900/50 to-transparent"></div>
    <div className="absolute bottom-8 left-8 right-8 rounded-b-3xl">
      <p className="text-white text-xl sm:text-2xl font-semibold">
        Developed with precision, delivered with care
      </p>
    </div>
  </div>
</div>

        </div>
      </div>

      {/* Core Values */}
      <div className="bg-neutral-900 py-24 px-6 mb-24">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-6">
              Our Core <span className="text-[#B18D0C]">Values</span>
            </h2>
            <p className="text-neutral-300 text-xl max-w-3xl mx-auto">
              The principles that guide every decision we make and every product we create
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
            {values.map((value, idx) => {
              const Icon = value.icon
              return (
                <div 
                  key={idx}
                  className="bg-neutral-800 rounded-2xl p-8 hover:bg-neutral-750 transition-all duration-300 border border-neutral-700 hover:border-[#B18D0C] group"
                >
                  <div className="bg-[#B18D0C]/10 p-4 rounded-xl inline-block mb-6 group-hover:bg-[#B18D0C]/20 transition-colors">
                    <Icon className="w-8 h-8 text-[#B18D0C]" />
                  </div>
                  <h3 className="text-xl font-bold text-white mb-3">{value.title}</h3>
                  <p className="text-neutral-400 leading-relaxed">{value.description}</p>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Journey Timeline */}
      <div className="max-w-6xl mx-auto px-6 py-16 mb-24">
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-neutral-900 mb-6">
            Our <span className="text-[#B18D0C]">Journey</span>
          </h2>
          <p className="text-neutral-600 text-xl max-w-3xl mx-auto">
            From a revolutionary idea to India's leading home-use chemical peel brand
          </p>
        </div>

        <div className="space-y-12">
          {milestones.map((milestone, idx) => (
            <div 
              key={idx}
              className="relative pl-8 md:pl-16 border-l-4 border-[#B18D0C]"
            >
              <div className="absolute left-0 -translate-x-1/2 bg-[#B18D0C] text-white w-12 h-12 rounded-full flex items-center justify-center font-bold shadow-lg">
                {idx + 1}
              </div>
              <div className="bg-white rounded-2xl p-8 shadow-lg border border-neutral-100 hover:shadow-xl transition-all">
                <div className="text-[#B18D0C] font-bold text-sm mb-2">{milestone.year}</div>
                <h3 className="text-2xl font-bold text-neutral-900 mb-3">{milestone.title}</h3>
                <p className="text-neutral-700 leading-relaxed text-lg">{milestone.description}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Features Grid */}
      <div className="bg-gradient-to-br from-neutral-50 to-white py-24 px-6 mb-24">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-neutral-900 mb-6">
              Why Choose <span className="text-[#B18D0C]">Instapeel</span>
            </h2>
            <p className="text-neutral-600 text-xl max-w-3xl mx-auto">
              We combine scientific rigor with practical accessibility
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-8">
            {features.map((feature, idx) => {
              const Icon = feature.icon
              return (
                <div 
                  key={idx}
                  className="bg-white rounded-2xl p-8 shadow-lg border border-neutral-100 hover:shadow-xl transition-all text-center group hover:border-[#B18D0C]"
                >
                  <div className="inline-flex items-center justify-center w-16 h-16 bg-[#B18D0C]/10 rounded-2xl mb-6 group-hover:bg-[#B18D0C]/20 transition-colors">
                    <Icon className="w-8 h-8 text-[#B18D0C]" />
                  </div>
                  <h3 className="text-xl font-bold text-neutral-900 mb-3">{feature.title}</h3>
                  <p className="text-neutral-600 leading-relaxed">{feature.description}</p>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Product Categories Highlight */}
      <div className="max-w-7xl mx-auto px-6 py-16 mb-24">
        <div className="bg-gradient-to-r from-[#B18D0C] to-[#8A6A09] rounded-3xl p-12 md:p-16 text-center text-white shadow-2xl">
          <h2 className="text-4xl md:text-5xl font-bold mb-6">
            Complete Skincare Solutions
          </h2>
          <p className="text-xl text-neutral-100 mb-12 max-w-3xl mx-auto">
            From glycolic face care to acne control and pigmentation treatment – we offer specialized chemical peel products for every skin concern
          </p>
          <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-6 max-w-4xl mx-auto">
            <div className="bg-white/10 backdrop-blur-sm rounded-xl p-6 border border-white/20">
              <h3 className="font-bold text-lg mb-2">Glycolic Face Care</h3>
              <p className="text-sm text-neutral-200">Exfoliation & renewal</p>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-xl p-6 border border-white/20">
              <h3 className="font-bold text-lg mb-2">Acne Control</h3>
              <p className="text-sm text-neutral-200">Clear, blemish-free skin</p>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-xl p-6 border border-white/20">
              <h3 className="font-bold text-lg mb-2">Pigmentation</h3>
              <p className="text-sm text-neutral-200">Even tone & brightness</p>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-xl p-6 border border-white/20">
              <h3 className="font-bold text-lg mb-2">Daily Care</h3>
              <p className="text-sm text-neutral-200">Maintain healthy skin</p>
            </div>
          </div>
        </div>
      </div>

      {/* Contact CTA */}
      <div className="max-w-6xl mx-auto px-6 pb-24">
        <div className="bg-neutral-900 rounded-3xl p-12 md:p-16 text-center relative overflow-hidden">
          <div className="absolute inset-0 opacity-10">
            <div className="absolute top-0 right-0 w-96 h-96 bg-[#B18D0C] rounded-full blur-3xl"></div>
          </div>
          <div className="relative z-10">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-6">
              Ready to Transform Your Skin?
            </h2>
            <p className="text-neutral-300 text-xl mb-10 max-w-2xl mx-auto">
              Experience the power of professional chemical peels in the comfort of your home. Join thousands of satisfied customers across India.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <a 
                href="/"
                className="inline-block bg-[#B18D0C] hover:bg-[#8A6A09] text-white font-bold py-4 px-10 rounded-xl transition-all duration-300 shadow-lg hover:shadow-xl text-lg"
              >
                Shop Now
              </a>
              <a 
                href="/contact-us"
                className="inline-block bg-white hover:bg-neutral-100 text-neutral-900 font-bold py-4 px-10 rounded-xl transition-all duration-300 shadow-lg hover:shadow-xl text-lg"
              >
                Contact Us
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}